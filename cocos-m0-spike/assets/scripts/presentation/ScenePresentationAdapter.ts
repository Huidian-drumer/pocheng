import { Color, Material, Mesh, MeshRenderer, Node, Vec3, primitives, utils } from 'cc';
import type { BattleViewState, UnitState } from '../core/types';
import { simulationToWorld } from './CoordinateMapper';
import { standardMaterial, translucentMaterial } from './MaterialFactory';

interface UnitVisual {
  root: Node;
  selection: Node;
}

export class ScenePresentationAdapter {
  private readonly unitVisuals = new Map<string, UnitVisual>();
  private readonly blue;
  private readonly blueDark;
  private readonly selectionMaterial;
  private readonly targetMarker: Node;

  constructor(private readonly root: Node, private readonly standardBase: Material, fogBase: Material) {
    this.blue = standardMaterial(this.standardBase, 'Player-Blue', new Color(43, 112, 188, 255), 0.62);
    this.blueDark = standardMaterial(this.standardBase, 'Player-Blue-Dark', new Color(23, 54, 94, 255), 0.7);
    this.selectionMaterial = translucentMaterial(fogBase, 'Selection', new Color(95, 215, 255, 188));
    this.buildEnvironment();
    this.targetMarker = this.buildTargetMarker();
  }

  public sync(view: Readonly<BattleViewState>, previous: ReadonlyMap<string, { x: number; y: number }>, alpha: number): void {
    const visibleIds = new Set<string>();
    for (const unit of view.units.filter((item) => item.faction === 'player')) {
      visibleIds.add(unit.id);
      let visual = this.unitVisuals.get(unit.id);
      if (!visual) {
        visual = this.createUnitVisual(unit);
        this.unitVisuals.set(unit.id, visual);
      }
      const from = previous.get(unit.id) ?? unit.position;
      const interpolated = {
        x: from.x + (unit.position.x - from.x) * alpha,
        y: from.y + (unit.position.y - from.y) * alpha,
      };
      visual.root.setPosition(simulationToWorld(interpolated, 0.52));
      visual.selection.active = view.selectedUnitId === unit.id;
    }
    for (const [id, visual] of this.unitVisuals) {
      if (visibleIds.has(id)) continue;
      visual.root.destroy();
      this.unitVisuals.delete(id);
    }
    this.targetMarker.active = view.units.some((unit) => unit.faction === 'player');
  }

  private buildEnvironment(): void {
    const grass = standardMaterial(this.standardBase, 'Terrain-Grass', new Color(89, 118, 75, 255), 0.96);
    const grassHigh = standardMaterial(this.standardBase, 'Terrain-High', new Color(104, 126, 84, 255), 0.94);
    const dirt = standardMaterial(this.standardBase, 'Road-Earth', new Color(151, 117, 73, 255), 0.98);
    const stone = standardMaterial(this.standardBase, 'Fortress-Stone', new Color(116, 119, 113, 255), 0.92);
    const stoneDark = standardMaterial(this.standardBase, 'Cliff-Stone', new Color(72, 77, 73, 255), 0.98);
    const wood = standardMaterial(this.standardBase, 'Wood', new Color(91, 59, 34, 255), 0.91);
    const leaves = standardMaterial(this.standardBase, 'Pine', new Color(37, 78, 50, 255), 0.88);
    const red = standardMaterial(this.standardBase, 'Target-Red', new Color(166, 48, 38, 255), 0.68);

    this.box('Ground-Mass', new Vec3(0, -0.34, 0.8), new Vec3(18, 0.7, 11.2), grass, false, true);
    this.box('Raised-Terrain', new Vec3(2.3, 0.35, -2.25), new Vec3(8.8, 1.4, 3.3), grassHigh, false, true);
    this.box('Cliff-Face', new Vec3(-2.05, 0.35, -2.25), new Vec3(0.45, 1.4, 3.3), stoneDark, true, true);
    this.box('Approach-Road', new Vec3(-1.3, 0.045, 1.6), new Vec3(2.2, 0.09, 7.2), dirt, false, true, -8);
    this.box('Short-Wall', new Vec3(2.0, 1.65, -1.2), new Vec3(6.2, 2.45, 0.7), stone, true, true);
    this.tower(-1.0, -1.2, stone);
    this.tower(5.0, -1.2, stone);
    for (const [x, z, scale] of [
      [-7.0, 3.7, 1.05], [-5.8, 4.7, 0.82], [6.9, 3.9, 0.94],
    ] as const) this.tree(x, z, scale, wood, leaves);
    this.box('Target-Plinth', new Vec3(0, 0.18, 2.3), new Vec3(1.25, 0.36, 1.25), red, true, true);
    this.flag(new Vec3(0, 0.36, 2.3), this.blue);
  }

  private buildTargetMarker(): Node {
    const node = this.cylinder('Move-Target', 0.48, 0.48, 0.05, 28, this.selectionMaterial, false, false);
    node.setPosition(simulationToWorld({ x: 600, y: 465 }, 0.12));
    node.active = false;
    return node;
  }

  private createUnitVisual(unit: UnitState): UnitVisual {
    const root = new Node(`Unit-${unit.id}`);
    root.parent = this.root;
    const body = this.cylinder('Body', 0.27, 0.31, 0.68, 10, this.blue, true, false, root);
    body.setPosition(0, 0, 0);
    const head = this.cylinder('Head', 0.19, 0.19, 0.26, 10, this.blueDark, true, false, root);
    head.setPosition(0, 0.46, 0);
    const shield = this.box('Shield', new Vec3(-0.29, 0.05, 0), new Vec3(0.08, 0.46, 0.42), this.blueDark, true, false, 0, root);
    shield.setRotationFromEuler(0, 0, 8);
    const selection = this.cylinder('Selection', 0.43, 0.43, 0.035, 24, this.selectionMaterial, false, false, root);
    selection.setPosition(0, -0.49, 0);
    return { root, selection };
  }

  private tower(x: number, z: number, material: Material): void {
    this.cylinder(`Tower-${x}`, 0.78, 0.9, 3.35, 10, material, true, true).setPosition(x, 1.95, z);
    this.box(`Tower-Crown-${x}`, new Vec3(x, 3.65, z), new Vec3(1.9, 0.28, 1.9), material, true, true);
  }

  private tree(x: number, z: number, scale: number, wood: Material, leaves: Material): void {
    const root = new Node(`Tree-${x}-${z}`);
    root.parent = this.root;
    root.setPosition(x, 0, z);
    const trunk = this.cylinder('Trunk', 0.12 * scale, 0.16 * scale, 1.1 * scale, 7, wood, true, true, root);
    trunk.setPosition(0, 0.55 * scale, 0);
    const crown = this.createMeshNode('Crown', primitives.cone(0.72 * scale, 1.9 * scale, { radialSegments: 8 }), leaves, true, false, root);
    crown.setPosition(0, 1.55 * scale, 0);
  }

  private flag(position: Vec3, material: Material): void {
    const pole = this.cylinder('Flag-Pole', 0.055, 0.055, 2.6, 8, material, true, false);
    pole.setPosition(position.x, position.y + 1.3, position.z);
    this.box('Flag-Banner', new Vec3(position.x + 0.52, position.y + 2.08, position.z), new Vec3(0.95, 0.65, 0.08), material, true, false);
  }

  private box(name: string, position: Vec3, size: Vec3, material: Material, casts: boolean, receives: boolean, yaw = 0, parent = this.root): Node {
    const node = this.createMeshNode(name, primitives.box({ width: size.x, height: size.y, length: size.z }), material, casts, receives, parent);
    node.setPosition(position);
    if (yaw !== 0) node.setRotationFromEuler(0, yaw, 0);
    return node;
  }

  private cylinder(name: string, top: number, bottom: number, height: number, segments: number, material: Material, casts: boolean, receives: boolean, parent = this.root): Node {
    return this.createMeshNode(name, primitives.cylinder(top, bottom, height, { radialSegments: segments }), material, casts, receives, parent);
  }

  private createMeshNode(name: string, geometry: primitives.IGeometry, material: Material, casts: boolean, receives: boolean, parent: Node): Node {
    const node = new Node(name);
    node.parent = parent;
    const renderer = node.addComponent(MeshRenderer);
    renderer.mesh = utils.MeshUtils.createMesh(geometry) as Mesh;
    renderer.setMaterial(material, 0);
    renderer.shadowCastingMode = casts ? MeshRenderer.ShadowCastingMode.ON : MeshRenderer.ShadowCastingMode.OFF;
    renderer.receiveShadow = receives;
    return node;
  }
}
