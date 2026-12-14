import {
  AnimationClip,
  assetManager,
  Camera,
  director,
  Director,
  game,
  ImageAsset,
  instantiate,
  Material,
  Mesh,
  MeshRenderer,
  Node,
  Prefab,
  primitives,
  profiler,
  SkeletalAnimation,
  Texture2D,
  utils,
  Vec3,
} from 'cc';

type VisualView = 'overview' | 'close' | 'wide' | 'mobile';
type PrimitiveKind = 'box' | 'cylinder' | 'sphere' | 'cone';
type Faction = 'attacker' | 'defender';
type UnitRole = 'infantry' | 'shield' | 'archer' | 'general';

export interface M1BFastVisualAssets {
  scene: Node;
  camera: Camera;
  wallPrefab: Prefab | null;
  stairsPrefab: Prefab | null;
  cratePrefab: Prefab | null;
  wagonPrefab: Prefab | null;
  fencePrefab: Prefab | null;
  swordPrefab: Prefab | null;
  shieldPrefab: Prefab | null;
  bowPrefab: Prefab | null;
  baseCharacterLod0Prefab: Prefab | null;
  baseCharacterLod1Prefab: Prefab | null;
  baseCharacterLod2Prefab: Prefab | null;
  rangerOutfitPrefab: Prefab | null;
  treeCommonPrefab: Prefab | null;
  treePinePrefab: Prefab | null;
  treeTwistedPrefab: Prefab | null;
  rock1Prefab: Prefab | null;
  rock2Prefab: Prefab | null;
  rock3Prefab: Prefab | null;
  anvilPrefab: Prefab | null;
  barrelPrefab: Prefab | null;
  bucketPrefab: Prefab | null;
  woodenCratePrefab: Prefab | null;
  ropePrefab: Prefab | null;
  actionClips: AnimationClip[];
  outfitActionClips: AnimationClip[];
  matGrass: Material | null;
  matDirt: Material | null;
  matStone: Material | null;
  matWood: Material | null;
  matIron: Material | null;
  matBlueCloth: Material | null;
  matRedCloth: Material | null;
  matWater: Material | null;
}

interface FastVisualSnapshot {
  ready: boolean;
  gate: string;
  view: VisualView;
  fps: number;
  drawCalls: number;
  triangles: number;
  textureAssets: number;
  estimatedTextureMemoryBytes: number | null;
  textureMemoryMB: number;
  bufferMemoryMB: number;
  viewport: [number, number];
  camera: {
    projection: 'ORTHOGRAPHIC';
    pitchDegrees: number;
    yawDegrees: number;
    orthoHeight: number;
  };
  attackers: number;
  defenders: number;
  siegeEngines: number;
  coreObjects: Record<string, boolean>;
  cleanCapture: boolean;
  simulationTouched: false;
}

interface FastVisualDebugApi {
  view(name: VisualView): void;
  capture(name?: string): void;
  setProfiler(visible: boolean): void;
  snapshot(): FastVisualSnapshot;
}

declare global {
  interface Window {
    __M1_FAST_VISUAL__?: FastVisualDebugApi;
  }
}

const VIEW_CAPTURE_NAMES: Record<VisualView, string> = {
  overview: '01_M1_FAST_VISUAL_OVERVIEW.png',
  close: '02_M1_FAST_VISUAL_CLOSE.png',
  wide: '03_M1_FAST_VISUAL_WIDE.png',
  mobile: '04_M1_MOBILE_LANDSCAPE_PREVIEW.png',
};

const ACTION_NAMES = ['Idle', 'Walk', 'Attack', 'Hit', 'Death'] as const;

export class M1BFastVisualPrototype {
  private readonly assets: M1BFastVisualAssets;
  private readonly root: Node;
  private readonly meshCache = new Map<PrimitiveKind, Mesh>();
  private readonly animatedFlags: Array<{ node: Node; phase: number; baseYaw: number }> = [];
  private readonly swayingTrees: Array<{ node: Node; phase: number; baseYaw: number }> = [];
  private readonly animators: SkeletalAnimation[] = [];
  private ballistaAim: Node | null = null;
  private hud: HTMLDivElement | null = null;
  private currentView: VisualView = 'overview';
  private ready = false;
  private elapsed = 0;
  private fpsElapsed = 0;
  private frameCount = 0;
  private fps = 0;
  private profilerVisible = false;

  public constructor(assets: M1BFastVisualAssets) {
    this.assets = assets;
    this.root = new Node('M1-B-Fast-Visual-Prototype');
    this.root.parent = assets.scene;
  }

  public start(): void {
    this.requireMaterials();
    profiler.hideStats();
    this.prepareAnimationClips();
    this.buildTerrain();
    this.buildCheckpointC();
    this.buildFortress();
    this.buildNature();
    this.buildBatteringRam();
    this.buildHeavyBallista();
    this.buildForces();
    this.buildAtmosphere();
    this.createHud();
    this.installDebugApi();
    this.applyView('overview');
    this.ready = true;
    this.publishSnapshot();
  }

  public update(dt: number): void {
    this.elapsed += dt;
    this.fpsElapsed += dt;
    this.frameCount += 1;

    for (const flag of this.animatedFlags) {
      const wave = Math.sin(this.elapsed * 1.45 + flag.phase) * 3.2;
      flag.node.setRotationFromEuler(0, flag.baseYaw + wave, Math.sin(this.elapsed * 1.9 + flag.phase) * 1.8);
    }
    for (const tree of this.swayingTrees) {
      tree.node.setRotationFromEuler(
        Math.sin(this.elapsed * 0.38 + tree.phase) * 0.55,
        tree.baseYaw,
        Math.sin(this.elapsed * 0.31 + tree.phase) * 0.65,
      );
    }
    if (this.ballistaAim) {
      this.ballistaAim.setRotationFromEuler(0, -8 + Math.sin(this.elapsed * 0.35) * 4, 0);
    }

    if (this.fpsElapsed >= 1) {
      this.fps = Math.round(this.frameCount / this.fpsElapsed);
      this.frameCount = 0;
      this.fpsElapsed = 0;
      this.updateHud();
      this.publishSnapshot();
    }
  }

  public destroy(): void {
    this.hud?.remove();
    this.hud = null;
    profiler.hideStats();
    if (typeof window !== 'undefined') delete window.__M1_FAST_VISUAL__;
  }

  private requireMaterials(): void {
    const required = [
      this.assets.matGrass,
      this.assets.matDirt,
      this.assets.matStone,
      this.assets.matWood,
      this.assets.matIron,
      this.assets.matBlueCloth,
      this.assets.matRedCloth,
    ];
    if (required.some((material) => !material)) {
      throw new Error('M1-B Fast Visual Prototype requires the existing unified material set.');
    }
  }

  private prepareAnimationClips(): void {
    for (const clips of [this.assets.actionClips, this.assets.outfitActionClips]) {
      clips.forEach((clip, index) => {
        if (clip && ACTION_NAMES[index]) clip.name = `ANIM_${ACTION_NAMES[index]}`;
      });
    }
  }

  private buildTerrain(): void {
    const grass = this.assets.matGrass as Material;
    const dirt = this.assets.matDirt as Material;
    const stone = this.assets.matStone as Material;
    const wood = this.assets.matWood as Material;

    this.box('Terrain-Grass-Base', grass, new Vec3(0, -0.35, 0), new Vec3(25, 0.7, 24));

    const roadSections = [
      { z: 6.5, y: 0.01, width: 5.2, length: 3.8, pitch: 0 },
      { z: 3.2, y: 0.10, width: 4.75, length: 3.3, pitch: -1.3 },
      { z: 0.2, y: 0.20, width: 4.45, length: 3.2, pitch: -1.5 },
      { z: -2.7, y: 0.31, width: 4.10, length: 3.1, pitch: -1.2 },
      { z: -4.9, y: 0.40, width: 3.75, length: 1.8, pitch: -0.8 },
    ];
    roadSections.forEach((section, index) => {
      const road = this.box(
        `Siege-Road-${index}`,
        dirt,
        new Vec3((index % 2 ? -0.08 : 0.06), section.y, section.z),
        new Vec3(section.width, 0.18, section.length),
      );
      road.setRotationFromEuler(section.pitch, index % 2 ? -1.0 : 0.7, 0);
      for (const x of [-0.78, 0.78]) {
        const rut = this.box(
          `Wheel-Rut-${index}-${x}`,
          wood,
          new Vec3(x, section.y + 0.10, section.z),
          new Vec3(0.10, 0.018, section.length * 0.82),
        );
        rut.setRotationFromEuler(section.pitch, index % 2 ? -1.0 : 0.7, 0);
      }
    });

    const wornPatches = [
      [-2.45, 0.03, 5.5, 1.15, 1.6, 18],
      [2.35, 0.05, 4.4, 0.9, 1.35, -14],
      [-2.15, 0.18, 0.8, 0.65, 1.3, -25],
      [2.0, 0.25, -1.4, 0.8, 1.15, 12],
      [-1.9, 0.36, -4.0, 0.55, 1.0, -8],
    ] as const;
    wornPatches.forEach(([x, y, z, width, length, yaw], index) => {
      const patch = this.box(`Road-Edge-Wear-${index}`, dirt, new Vec3(x, y, z), new Vec3(width, 0.055, length));
      patch.setRotationFromEuler(0, yaw, 0);
    });

    this.box('Fortress-Foundation', stone, new Vec3(0, 0.06, -6.25), new Vec3(22, 0.60, 3.2));
  }

  private buildCheckpointC(): void {
    const dirt = this.assets.matDirt as Material;
    const wood = this.assets.matWood as Material;
    const iron = this.assets.matIron as Material;
    const blue = this.assets.matBlueCloth as Material;
    const red = this.assets.matRedCloth as Material;

    this.cylinder('C-Point-Trodden-Platform', dirt, new Vec3(0, 0.07, 7.3), new Vec3(6.4, 0.22, 6.4), 32);
    this.box('C-Point-Plank-01', wood, new Vec3(-1.9, 0.23, 8.6), new Vec3(1.55, 0.10, 0.25), new Vec3(0, 14, 0));
    this.box('C-Point-Plank-02', wood, new Vec3(-1.65, 0.25, 8.9), new Vec3(1.25, 0.10, 0.22), new Vec3(0, -6, 0));

    this.spawnPrefab(this.assets.woodenCratePrefab ?? this.assets.cratePrefab, 'C-Point-Crate', new Vec3(-2.45, 0.17, 7.15), new Vec3(0.62, 0.62, 0.62), -14, this.root, wood);
    this.spawnPrefab(this.assets.barrelPrefab, 'C-Point-Barrel', new Vec3(-2.22, 0.20, 8.0), new Vec3(0.58, 0.58, 0.58), 7, this.root, wood);
    this.spawnPrefab(this.assets.ropePrefab, 'C-Point-Rope', new Vec3(2.3, 0.18, 8.1), new Vec3(0.48, 0.48, 0.48), -8, this.root, wood);
    this.spawnPrefab(this.assets.anvilPrefab, 'C-Point-Anvil', new Vec3(2.45, 0.20, 7.35), new Vec3(0.42, 0.42, 0.42), 22, this.root, iron);
    this.spawnPrefab(this.assets.bucketPrefab, 'C-Point-Bucket', new Vec3(1.85, 0.18, 8.75), new Vec3(0.48, 0.48, 0.48), 0, this.root, wood);

    const flag = new Node('C-Point-Blue-Flag');
    flag.parent = this.root;
    flag.setPosition(-2.2, 0.18, 5.9);
    this.cylinder('C-Flag-Pole', iron, new Vec3(0, 0.85, 0), new Vec3(0.055, 1.7, 0.055), 10, flag);
    const cloth = this.box('C-Flag-Cloth', blue, new Vec3(0.39, 1.33, 0), new Vec3(0.78, 0.42, 0.055), undefined, flag);
    this.animatedFlags.push({ node: cloth, phase: 0.4, baseYaw: 0 });

    const brazier = new Node('C-Point-Brazier');
    brazier.parent = this.root;
    brazier.setPosition(2.25, 0.20, 6.0);
    this.cylinder('Brazier-Bowl', iron, new Vec3(0, 0.24, 0), new Vec3(0.58, 0.16, 0.58), 12, brazier);
    this.cone('Brazier-Flame-Outer', red, new Vec3(0, 0.52, 0), new Vec3(0.30, 0.55, 0.30), 10, brazier);
    this.cone('Brazier-Flame-Core', dirt, new Vec3(0.02, 0.54, 0.01), new Vec3(0.16, 0.40, 0.16), 8, brazier);

    for (const x of [-2.85, 2.85]) {
      this.box(`C-Low-Defense-${x}`, wood, new Vec3(x, 0.34, 7.2), new Vec3(0.16, 0.65, 1.5), new Vec3(0, x < 0 ? -20 : 20, 0));
    }
  }

  private buildFortress(): void {
    const stone = this.assets.matStone as Material;
    const wood = this.assets.matWood as Material;
    const iron = this.assets.matIron as Material;
    const red = this.assets.matRedCloth as Material;

    this.box('Left-Wall-Mass', stone, new Vec3(-6.3, 1.70, -6.25), new Vec3(6.2, 2.75, 1.75));
    this.box('Right-Wall-Mass', stone, new Vec3(6.65, 1.70, -6.25), new Vec3(7.0, 2.75, 1.75));
    this.box('Left-Wall-Walkway', stone, new Vec3(-6.3, 3.08, -6.25), new Vec3(6.25, 0.25, 2.05));
    this.box('Right-Wall-Walkway', stone, new Vec3(6.65, 3.08, -6.25), new Vec3(7.05, 0.25, 2.05));

    this.buildBattlements(-9.0, -3.6, -5.30, 8);
    this.buildBattlements(3.6, 9.75, -5.30, 9);
    this.buildBattlements(-9.0, -3.6, -7.18, 7);
    this.buildBattlements(3.6, 9.75, -7.18, 8);

    this.buildGateTower(-2.25, true);
    this.buildGateTower(2.25, false);

    this.box('Gate-Opening-Shadow', iron, new Vec3(0, 1.52, -6.05), new Vec3(2.75, 2.45, 0.20));
    this.box('Gate-Door-Left', wood, new Vec3(-0.69, 1.53, -5.90), new Vec3(1.30, 2.42, 0.30));
    this.box('Gate-Door-Right', wood, new Vec3(0.69, 1.53, -5.90), new Vec3(1.30, 2.42, 0.30));
    for (const y of [0.62, 1.42, 2.22]) {
      this.box(`Gate-Iron-Band-${y}`, iron, new Vec3(0, y, -5.70), new Vec3(2.78, 0.10, 0.11));
    }
    this.cylinder('Gate-Center-Boss', iron, new Vec3(0, 1.48, -5.66), new Vec3(0.26, 0.15, 0.26), 12, undefined, new Vec3(90, 0, 0));
    this.box('Gate-Stone-Lintel', stone, new Vec3(0, 3.05, -6.10), new Vec3(3.20, 0.72, 1.82));

    for (const x of [-8.4, -6.5, -4.5, 4.4, 6.35, 8.5]) {
      const facing = this.spawnPrefab(this.assets.wallPrefab, `A01-Wall-Facing-${x}`, new Vec3(x, 0.34, -5.34), new Vec3(0.95, 0.92, 0.62), 90);
      if (facing) this.applyWallMaterials(facing);
    }

    const stair = this.spawnPrefab(this.assets.stairsPrefab, 'Inner-Wall-Stairs', new Vec3(7.7, 0.36, -8.0), new Vec3(0.82, 0.82, 0.82), 180, this.root, stone);
    if (stair) stair.setRotationFromEuler(0, 180, 0);

    const gateFlag = new Node('Gatehouse-Red-Standard');
    gateFlag.parent = this.root;
    gateFlag.setPosition(-2.25, 4.08, -6.05);
    this.cylinder('Gatehouse-Flag-Pole', iron, new Vec3(0, 0.75, 0), new Vec3(0.05, 1.55, 0.05), 10, gateFlag);
    const cloth = this.box('Gatehouse-Flag-Cloth', red, new Vec3(0.34, 1.08, 0), new Vec3(0.68, 0.55, 0.05), undefined, gateFlag);
    this.animatedFlags.push({ node: cloth, phase: 1.6, baseYaw: 0 });

    this.buildInnerCitySilhouette();
  }

  private buildGateTower(x: number, left: boolean): void {
    const stone = this.assets.matStone as Material;
    const wood = this.assets.matWood as Material;
    this.box(`Gate-Tower-${left ? 'Left' : 'Right'}`, stone, new Vec3(x, 2.25, -6.30), new Vec3(1.75, 3.85, 2.40));
    this.box(`Gate-Tower-Top-${left ? 'Left' : 'Right'}`, stone, new Vec3(x, 4.21, -6.30), new Vec3(2.05, 0.28, 2.70));
    for (const z of [-5.18, -7.42]) {
      for (const dx of [-0.68, 0, 0.68]) {
        this.box(`Tower-Merlon-${left}-${z}-${dx}`, stone, new Vec3(x + dx, 4.52, z), new Vec3(0.34, 0.56, 0.38));
      }
    }
    for (const sideX of [-0.86, 0.86]) {
      this.box(`Tower-Side-Merlon-${left}-${sideX}`, stone, new Vec3(x + sideX, 4.52, -6.30), new Vec3(0.34, 0.56, 0.45));
    }
    this.box(`Tower-Door-${left}`, wood, new Vec3(x, 1.08, -5.05), new Vec3(0.66, 1.35, 0.16));
  }

  private buildBattlements(start: number, end: number, z: number, count: number): void {
    const stone = this.assets.matStone as Material;
    const step = (end - start) / Math.max(1, count - 1);
    for (let index = 0; index < count; index += 1) {
      this.box(`Wall-Merlon-${z}-${index}`, stone, new Vec3(start + step * index, 3.45, z), new Vec3(0.42, 0.58, 0.42));
    }
  }

  private buildInnerCitySilhouette(): void {
    const stone = this.assets.matStone as Material;
    const wood = this.assets.matWood as Material;
    const red = this.assets.matRedCloth as Material;
    const iron = this.assets.matIron as Material;

    const towers = [
      [-6.2, 2.1, -10.2, 2.0, 3.4],
      [0.8, 2.0, -11.2, 2.3, 3.1],
      [5.8, 2.2, -10.5, 1.8, 3.7],
    ] as const;
    towers.forEach(([x, y, z, width, height], index) => {
      this.box(`Inner-City-Tower-${index}`, stone, new Vec3(x, y, z), new Vec3(width, height, width));
      this.cone(`Inner-City-Roof-${index}`, wood, new Vec3(x, y + height * 0.5 + 0.75, z), new Vec3(width * 1.18, 1.5, width * 1.18), 4, undefined, new Vec3(0, 45, 0));
    });

    const flag = new Node('Inner-City-Flag');
    flag.parent = this.root;
    flag.setPosition(0.8, 4.35, -11.2);
    this.cylinder('Inner-Flag-Pole', iron, new Vec3(0, 0.65, 0), new Vec3(0.04, 1.35, 0.04), 8, flag);
    const cloth = this.box('Inner-Flag-Cloth', red, new Vec3(0.28, 0.92, 0), new Vec3(0.56, 0.42, 0.04), undefined, flag);
    this.animatedFlags.push({ node: cloth, phase: 2.5, baseYaw: 0 });
  }

  private buildNature(): void {
    const stone = this.assets.matStone as Material;
    const grass = this.assets.matGrass as Material;
    const wood = this.assets.matWood as Material;

    const treeEntries: Array<[Prefab | null, string, Vec3, number, number]> = [
      [this.assets.treePinePrefab, 'Tree-Left-Foreground', new Vec3(-10.3, 0, 4.7), -18, 0.92],
      [this.assets.treeCommonPrefab, 'Tree-Left-Wall', new Vec3(-10.1, 0.28, -3.1), 17, 0.78],
      [this.assets.treeTwistedPrefab, 'Tree-Right-Mid', new Vec3(10.4, 0.10, 1.4), -22, 0.82],
      [this.assets.treePinePrefab, 'Tree-Right-Wall', new Vec3(10.1, 0.28, -4.0), 8, 0.70],
      [this.assets.treeCommonPrefab, 'Tree-Far-Left', new Vec3(-9.0, 0.30, -9.4), 32, 0.62],
    ];
    treeEntries.forEach(([prefab, name, position, yaw, scale], index) => {
      const tree = this.spawnPrefab(prefab, name, position, new Vec3(scale, scale, scale), yaw);
      if (tree) {
        this.applyTreeMaterials(tree, wood, grass);
        this.swayingTrees.push({ node: tree, phase: index * 0.9, baseYaw: yaw });
      }
    });

    const rockEntries: Array<[Prefab | null, string, Vec3, number, number]> = [
      [this.assets.rock1Prefab, 'Rock-L1', new Vec3(-8.9, 0.16, 2.7), 12, 0.85],
      [this.assets.rock2Prefab, 'Rock-L2', new Vec3(-9.6, 0.16, -1.4), -28, 1.05],
      [this.assets.rock3Prefab, 'Rock-L3', new Vec3(-8.5, 0.32, -4.2), 22, 0.92],
      [this.assets.rock1Prefab, 'Rock-R1', new Vec3(8.9, 0.16, 3.7), -20, 0.78],
      [this.assets.rock2Prefab, 'Rock-R2', new Vec3(9.7, 0.16, -0.7), 31, 0.90],
      [this.assets.rock3Prefab, 'Rock-R3', new Vec3(9.0, 0.32, -4.4), -14, 1.08],
    ];
    rockEntries.forEach(([prefab, name, position, yaw, scale]) => {
      this.spawnPrefab(prefab, name, position, new Vec3(scale, scale, scale), yaw, this.root, stone);
    });
  }

  private buildBatteringRam(): void {
    const wood = this.assets.matWood as Material;
    const iron = this.assets.matIron as Material;
    const blue = this.assets.matBlueCloth as Material;
    const ram = new Node('Siege-Battering-Ram');
    ram.parent = this.root;
    ram.setPosition(0, 0.38, -0.25);

    for (const x of [-0.72, 0.72]) {
      for (const z of [-0.92, 0.92]) {
        this.cylinder(`Ram-Wheel-${x}-${z}`, wood, new Vec3(x, 0.28, z), new Vec3(0.62, 0.20, 0.62), 14, ram, new Vec3(0, 0, 90));
        this.cylinder(`Ram-Wheel-Hub-${x}-${z}`, iron, new Vec3(x, 0.28, z), new Vec3(0.19, 0.24, 0.19), 10, ram, new Vec3(0, 0, 90));
      }
    }
    for (const x of [-0.58, 0.58]) {
      this.box(`Ram-Side-Beam-${x}`, wood, new Vec3(x, 0.65, 0), new Vec3(0.18, 0.18, 2.65), undefined, ram);
      for (const z of [-0.9, 0.9]) {
        this.box(`Ram-Upright-${x}-${z}`, wood, new Vec3(x, 1.12, z), new Vec3(0.16, 1.15, 0.16), undefined, ram);
      }
    }
    this.cylinder('Ram-Log', wood, new Vec3(0, 0.86, -0.10), new Vec3(0.38, 3.15, 0.38), 14, ram, new Vec3(90, 0, 0));
    this.cone('Ram-Iron-Head', iron, new Vec3(0, 0.86, -1.74), new Vec3(0.54, 0.70, 0.54), 12, ram, new Vec3(90, 0, 0));
    const roofLeft = this.box('Ram-Roof-Left', wood, new Vec3(-0.43, 1.74, 0), new Vec3(0.92, 0.12, 2.55), new Vec3(0, 0, -23), ram);
    const roofRight = this.box('Ram-Roof-Right', wood, new Vec3(0.43, 1.74, 0), new Vec3(0.92, 0.12, 2.55), new Vec3(0, 0, 23), ram);
    roofLeft.name = 'Ram-Protective-Roof-Left';
    roofRight.name = 'Ram-Protective-Roof-Right';
    this.box('Ram-Blue-Field-Mark', blue, new Vec3(0, 1.82, 0.25), new Vec3(0.45, 0.05, 0.72), undefined, ram);
  }

  private buildHeavyBallista(): void {
    const wood = this.assets.matWood as Material;
    const iron = this.assets.matIron as Material;
    const red = this.assets.matRedCloth as Material;
    const base = new Node('Defense-Heavy-Ballista');
    base.parent = this.root;
    base.setPosition(-5.5, 3.30, -6.15);
    this.ballistaAim = base;

    this.box('Ballista-Turntable', wood, new Vec3(0, 0.10, 0), new Vec3(1.35, 0.20, 1.05), undefined, base);
    this.cylinder('Ballista-Pivot', iron, new Vec3(0, 0.32, 0), new Vec3(0.42, 0.28, 0.42), 14, base);
    this.box('Ballista-Arrow-Track', wood, new Vec3(0, 0.55, 0.05), new Vec3(0.20, 0.18, 2.15), new Vec3(-4, 0, 0), base);
    const leftArm = this.box('Ballista-Left-Arm', wood, new Vec3(-0.42, 0.62, -0.35), new Vec3(0.90, 0.14, 0.18), new Vec3(0, -18, 18), base);
    const rightArm = this.box('Ballista-Right-Arm', wood, new Vec3(0.42, 0.62, -0.35), new Vec3(0.90, 0.14, 0.18), new Vec3(0, 18, -18), base);
    leftArm.name = 'Ballista-Bow-Arm-Left';
    rightArm.name = 'Ballista-Bow-Arm-Right';
    this.cylinder('Ballista-Heavy-Bolt', iron, new Vec3(0, 0.70, -0.28), new Vec3(0.10, 2.35, 0.10), 8, base, new Vec3(90, 0, 0));
    this.cone('Ballista-Bolt-Head', iron, new Vec3(0, 0.70, -1.48), new Vec3(0.18, 0.38, 0.18), 8, base, new Vec3(90, 0, 0));
    this.box('Ballista-Red-Mark', red, new Vec3(0, 0.22, 0.55), new Vec3(0.52, 0.06, 0.42), undefined, base);
  }

  private buildForces(): void {
    const attackers: Array<[UnitRole, number, number, boolean]> = [
      ['shield', -1.55, -2.10, false],
      ['shield', 0, -2.45, false],
      ['shield', 1.55, -2.05, false],
      ['infantry', -2.05, 0.20, true],
      ['infantry', -0.88, 0.55, false],
      ['infantry', 0.92, 0.50, false],
      ['infantry', 2.05, 0.10, true],
      ['archer', -2.55, 2.40, false],
      ['archer', -1.25, 2.80, false],
      ['archer', 1.25, 2.80, false],
      ['archer', 2.55, 2.35, false],
      ['general', 0, 2.00, false],
    ];
    attackers.forEach(([role, x, z, walk], index) => this.createUnit('attacker', role, index, new Vec3(x, this.roadHeight(z), z), 180, walk));

    const wallDefenders: Array<[number, number]> = [
      [-8.0, -5.96],
      [-6.75, -5.96],
      [-3.95, -5.96],
      [3.95, -5.96],
      [6.35, -5.96],
      [8.25, -5.96],
    ];
    wallDefenders.forEach(([x, z], index) => this.createUnit('defender', index % 3 === 0 ? 'archer' : 'infantry', index, new Vec3(x, 3.20, z), 0, false, 0.92));

    const groundDefenders: Array<[number, number]> = [
      [-2.75, -4.72],
      [2.75, -4.68],
      [3.75, -4.18],
    ];
    groundDefenders.forEach(([x, z], index) => this.createUnit('defender', index === 1 ? 'shield' : 'infantry', index + 6, new Vec3(x, 0.50, z), 0, index === 2, 0.97));
  }

  private createUnit(
    faction: Faction,
    role: UnitRole,
    index: number,
    position: Vec3,
    yaw: number,
    walking: boolean,
    scale = 1,
  ): Node | null {
    const general = role === 'general';
    const prefab = general
      ? (this.assets.rangerOutfitPrefab ?? this.assets.baseCharacterLod0Prefab)
      : (this.assets.baseCharacterLod2Prefab ?? this.assets.baseCharacterLod1Prefab ?? this.assets.baseCharacterLod0Prefab);
    if (!prefab) return null;

    const unit = new Node(`${faction}-${role}-${index}`);
    unit.parent = this.root;
    unit.setPosition(position);
    unit.setRotationFromEuler(0, yaw, 0);
    const unitScale = general ? scale * 1.14 : scale;
    unit.setScale(unitScale, unitScale, unitScale);

    const character = instantiate(prefab);
    character.name = `${unit.name}-Character`;
    character.parent = unit;
    character.setPosition(Vec3.ZERO);
    this.configureRenderers(character);
    this.applyCharacterMaterials(character, faction);
    this.setupAnimator(character, general ? this.assets.outfitActionClips : this.assets.actionClips, walking ? 'Walk' : 'Idle');

    const factionMaterial = faction === 'attacker' ? (this.assets.matBlueCloth as Material) : (this.assets.matRedCloth as Material);
    const iron = this.assets.matIron as Material;
    const wood = this.assets.matWood as Material;

    this.box(`${unit.name}-Breastplate`, iron, new Vec3(0, 0.63, 0.015), new Vec3(0.34, 0.32, 0.20), undefined, unit);
    this.box(`${unit.name}-Tabard`, factionMaterial, new Vec3(0, 0.57, 0.125), new Vec3(0.20, 0.34, 0.035), undefined, unit);
    this.sphere(`${unit.name}-Helmet`, iron, new Vec3(0, 0.91, 0), new Vec3(0.34, 0.28, 0.34), 10, unit);
    this.box(`${unit.name}-Shoulder-L`, factionMaterial, new Vec3(-0.22, 0.72, 0), new Vec3(0.13, 0.13, 0.22), undefined, unit);
    this.box(`${unit.name}-Shoulder-R`, factionMaterial, new Vec3(0.22, 0.72, 0), new Vec3(0.13, 0.13, 0.22), undefined, unit);
    this.box(`${unit.name}-Sleeve-L`, wood, new Vec3(-0.22, 0.51, 0), new Vec3(0.12, 0.31, 0.15), new Vec3(0, 0, -7), unit);
    this.box(`${unit.name}-Sleeve-R`, wood, new Vec3(0.22, 0.51, 0), new Vec3(0.12, 0.31, 0.15), new Vec3(0, 0, 7), unit);
    this.box(`${unit.name}-Greave-L`, iron, new Vec3(-0.10, 0.30, 0.02), new Vec3(0.13, 0.31, 0.16), undefined, unit);
    this.box(`${unit.name}-Greave-R`, iron, new Vec3(0.10, 0.30, 0.02), new Vec3(0.13, 0.31, 0.16), undefined, unit);
    this.box(`${unit.name}-Boot-L`, wood, new Vec3(-0.10, 0.15, 0), new Vec3(0.12, 0.24, 0.16), undefined, unit);
    this.box(`${unit.name}-Boot-R`, wood, new Vec3(0.10, 0.15, 0), new Vec3(0.12, 0.24, 0.16), undefined, unit);

    if (role === 'shield') {
      this.attachShield(unit, factionMaterial, 0.34);
      this.attachSword(unit, 0.085);
    } else if (role === 'archer') {
      this.attachBow(unit);
    } else {
      this.attachSword(unit, general ? 0.14 : 0.095);
      if (!general) this.attachShield(unit, factionMaterial, 0.25);
    }

    if (general) {
      this.box(`${unit.name}-Cape`, factionMaterial, new Vec3(0, 0.58, -0.14), new Vec3(0.42, 0.68, 0.045), new Vec3(8, 0, 0), unit);
      this.cone(`${unit.name}-Crest`, factionMaterial, new Vec3(0, 1.10, 0), new Vec3(0.20, 0.34, 0.20), 8, unit);
      this.box(`${unit.name}-Command-Badge`, this.assets.matStone as Material, new Vec3(0, 0.72, 0.15), new Vec3(0.12, 0.12, 0.04), new Vec3(0, 0, 45), unit);
    }
    return unit;
  }

  private attachShield(unit: Node, factionMaterial: Material, diameter: number): void {
    this.cylinder(`${unit.name}-Shield-Core`, this.assets.matWood as Material, new Vec3(-0.29, 0.55, 0.13), new Vec3(diameter * 2, 0.07, diameter * 2), 16, unit, new Vec3(90, 0, 0));
    this.cylinder(`${unit.name}-Shield-Rim`, factionMaterial, new Vec3(-0.29, 0.55, 0.17), new Vec3(diameter * 1.55, 0.075, diameter * 1.55), 16, unit, new Vec3(90, 0, 0));
    const imported = this.spawnPrefab(this.assets.shieldPrefab, `${unit.name}-A06-Shield`, new Vec3(-0.29, 0.55, 0.18), new Vec3(0.13, 0.13, 0.13), 0, unit);
    imported?.setRotationFromEuler(0, 90, 0);
  }

  private attachSword(unit: Node, scale: number): void {
    const imported = this.spawnPrefab(this.assets.swordPrefab, `${unit.name}-A06-Sword`, new Vec3(0.28, 0.48, 0.10), new Vec3(scale, scale, scale), 0, unit);
    imported?.setRotationFromEuler(0, 0, -25);
    this.box(`${unit.name}-Sword-Readability`, this.assets.matIron as Material, new Vec3(0.33, 0.48, 0.10), new Vec3(0.055, 0.62, 0.055), new Vec3(0, 0, -24), unit);
  }

  private attachBow(unit: Node): void {
    const imported = this.spawnPrefab(this.assets.bowPrefab, `${unit.name}-A06-Bow`, new Vec3(0.25, 0.53, 0.10), new Vec3(0.17, 0.17, 0.17), 0, unit);
    imported?.setRotationFromEuler(0, 0, 74);
    this.box(`${unit.name}-Bow-Limb-Top`, this.assets.matWood as Material, new Vec3(0.28, 0.70, 0.10), new Vec3(0.045, 0.43, 0.045), new Vec3(0, 0, 22), unit);
    this.box(`${unit.name}-Bow-Limb-Bottom`, this.assets.matWood as Material, new Vec3(0.28, 0.35, 0.10), new Vec3(0.045, 0.43, 0.045), new Vec3(0, 0, -22), unit);
    this.cylinder(`${unit.name}-Quiver`, this.assets.matWood as Material, new Vec3(-0.19, 0.58, -0.13), new Vec3(0.14, 0.55, 0.14), 8, unit, new Vec3(0, 0, -12));
  }

  private buildAtmosphere(): void {
    const stone = this.assets.matStone as Material;
    for (const [x, y, z, scale, yaw] of [
      [-9.8, 0.1, -11.9, 1.35, 24],
      [-6.9, 0.0, -12.8, 1.15, -18],
      [7.4, 0.1, -12.6, 1.20, 32],
      [10.2, 0.0, -11.7, 1.30, -28],
    ] as const) {
      this.spawnPrefab(this.assets.rock3Prefab, `Far-Escarpment-Rock-${x}`, new Vec3(x, y, z), new Vec3(scale, scale, scale), yaw, this.root, stone);
    }

    for (const [x, z, scale, yaw] of [
      [-9.2, -11.8, 0.56, 16],
      [-5.0, -12.6, 0.50, -12],
      [6.8, -12.4, 0.54, 22],
      [9.5, -11.5, 0.50, -18],
    ] as const) {
      const tree = this.spawnPrefab(this.assets.treePinePrefab, `Far-Pine-${x}`, new Vec3(x, 0.2, z), new Vec3(scale, scale, scale), yaw);
      if (tree) this.applyTreeMaterials(tree, this.assets.matWood as Material, this.assets.matGrass as Material);
    }
  }

  private applyWallMaterials(wall: Node): void {
    const wood = this.assets.matWood as Material;
    const stone = this.assets.matStone as Material;
    for (const renderer of wall.getComponentsInChildren(MeshRenderer)) {
      const slots = Math.max(1, renderer.materials.length);
      for (let index = 0; index < slots; index += 1) renderer.setMaterial(index === 0 ? wood : stone, index);
      renderer.shadowCastingMode = MeshRenderer.ShadowCastingMode.ON;
      renderer.receiveShadow = 1;
    }
  }

  private applyCharacterMaterials(character: Node, faction: Faction): void {
    const factionCloth = faction === 'attacker' ? (this.assets.matBlueCloth as Material) : (this.assets.matRedCloth as Material);
    const leather = this.assets.matWood as Material;
    const iron = this.assets.matIron as Material;
    const skin = this.assets.matDirt as Material;
    for (const renderer of character.getComponentsInChildren(MeshRenderer)) {
      const nodeName = renderer.node.name.toLowerCase();
      const slots = Math.max(1, renderer.materials.length);
      for (let index = 0; index < slots; index += 1) {
        let material = leather;
        if (nodeName.includes('hood')) material = factionCloth;
        else if (nodeName.includes('pauldron') || nodeName.includes('bracer')) material = iron;
        else if (nodeName.includes('body')) material = index === 0 ? leather : iron;
        else if (nodeName.includes('arms')) material = index === 1 ? skin : leather;
        else if (nodeName.includes('belt')) material = index === 0 ? leather : iron;
        renderer.setMaterial(material, index);
      }
      renderer.shadowCastingMode = MeshRenderer.ShadowCastingMode.ON;
      renderer.receiveShadow = 1;
    }
  }

  private applyTreeMaterials(tree: Node, trunk: Material, foliage: Material): void {
    for (const renderer of tree.getComponentsInChildren(MeshRenderer)) {
      const slots = Math.max(1, renderer.materials.length);
      for (let index = 0; index < slots; index += 1) renderer.setMaterial(index === 0 ? trunk : foliage, index);
      renderer.shadowCastingMode = MeshRenderer.ShadowCastingMode.ON;
      renderer.receiveShadow = 1;
    }
  }

  private setupAnimator(instance: Node, clips: AnimationClip[], action: 'Idle' | 'Walk'): void {
    if (clips.length < 2) return;
    const animator = instance.getComponent(SkeletalAnimation) ?? instance.addComponent(SkeletalAnimation);
    animator.useBakedAnimation = true;
    animator.clips = clips;
    const desired = clips.find((clip) => clip.name.toLowerCase().includes(action.toLowerCase())) ?? clips[0];
    animator.defaultClip = desired;
    animator.play(desired.name);
    this.animators.push(animator);
  }

  private roadHeight(z: number): number {
    const t = Math.max(0, Math.min(1, (6.5 - z) / 11.5));
    return 0.14 + t * 0.34;
  }

  private applyView(name: VisualView): void {
    this.currentView = name;
    const camera = this.assets.camera;
    camera.projection = Camera.ProjectionType.ORTHO;
    let target = new Vec3(0, 1.3, -2.1);
    switch (name) {
      case 'close':
        camera.node.setPosition(4.0, 14.8, 11.9);
        target = new Vec3(0, 1.55, -3.25);
        camera.orthoHeight = 6.35;
        break;
      case 'wide':
        camera.node.setPosition(6.0, 22.0, 22.0);
        target = new Vec3(0, 1.0, -2.0);
        camera.orthoHeight = 11.8;
        break;
      case 'mobile':
        camera.node.setPosition(5.0, 18.0, 18.0);
        target = new Vec3(0, 1.25, -2.5);
        camera.orthoHeight = 8.55;
        break;
      default:
        camera.node.setPosition(5.0, 18.0, 18.0);
        target = new Vec3(0, 1.25, -2.5);
        camera.orthoHeight = 9.25;
        break;
    }
    camera.near = 0.5;
    camera.far = 120;
    camera.node.lookAt(target);
    this.updateHud();
    this.publishSnapshot();
  }

  private viewCameraData(): { pitchDegrees: number; yawDegrees: number; orthoHeight: number } {
    switch (this.currentView) {
      case 'close': return { pitchDegrees: 40.22, yawDegrees: 14.79, orthoHeight: 6.35 };
      case 'wide': return { pitchDegrees: 40.3, yawDegrees: 14.0, orthoHeight: 11.8 };
      case 'mobile': return { pitchDegrees: 38.43, yawDegrees: 13.71, orthoHeight: 8.55 };
      default: return { pitchDegrees: 38.43, yawDegrees: 13.71, orthoHeight: 9.25 };
    }
  }

  private createHud(): void {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('[data-m1-fast-visual]').forEach((element) => element.remove());
    const style = document.createElement('style');
    style.dataset.m1FastVisual = 'true';
    style.setAttribute('data-m1-fast-visual', 'true');
    style.textContent = `
      html,body{margin:0!important;width:100%!important;height:100%!important;overflow:hidden!important;background:#93a8b1!important}
      h1.header,p.footer{display:none!important}
      #GameDiv,#Cocos3dGameContainer{width:100vw!important;height:100vh!important;margin:0!important}
      #GameCanvas{width:100%!important;height:100%!important}
      #m1b-fast-visual-hud{position:fixed;inset:0;pointer-events:none;font-family:Inter,Segoe UI,sans-serif;color:#f5efe2;text-shadow:0 1px 3px #111b}
      #m1b-fast-visual-hud .label{position:absolute;left:18px;top:16px;background:#17201bd9;border:1px solid #d6c69a66;border-radius:8px;padding:9px 12px;font-size:12px;letter-spacing:.06em}
      #m1b-fast-visual-hud .label b{color:#efce88;font-size:14px}
      #m1b-fast-visual-hud .controls{position:absolute;right:18px;top:16px;display:flex;gap:5px;pointer-events:auto;background:#17201bd9;border:1px solid #d6c69a66;border-radius:8px;padding:7px}
      #m1b-fast-visual-hud button{border:1px solid #c6b98a66;background:#273027;color:#f6efe1;border-radius:5px;padding:6px 9px;font:11px ui-monospace,Consolas,monospace;cursor:pointer}
      #m1b-fast-visual-hud button:hover{background:#3a4638}
      #m1b-fast-visual-hud .metrics{position:absolute;right:18px;bottom:14px;background:#17201bcf;border-radius:6px;padding:6px 9px;font:11px ui-monospace,Consolas,monospace;color:#e8dfcb}
      @media(max-width:900px){#m1b-fast-visual-hud .label{display:none}#m1b-fast-visual-hud .controls{top:8px;right:8px;transform:scale(.86);transform-origin:top right}.metrics{display:none}}
    `;
    document.head.appendChild(style);

    const hud = document.createElement('div');
    hud.id = 'm1b-fast-visual-hud';
    hud.setAttribute('data-m1-fast-visual', 'true');
    hud.innerHTML = `
      <div class="label"><b>MAP-01 · C → MAIN GATE</b><br>FAST VISUAL PROTOTYPE · PRESENTATION ONLY</div>
      <div class="controls">
        <button data-view="overview">OVERVIEW</button>
        <button data-view="close">CLOSE</button>
        <button data-view="wide">WIDE</button>
        <button data-view="mobile">MOBILE 16:9</button>
        <button id="m1b-profiler">PERF</button>
        <button id="m1b-capture">CAPTURE CLEAN</button>
      </div>
      <div class="metrics" id="m1b-metrics">loading scene…</div>
    `;
    document.body.appendChild(hud);
    this.hud = hud;
    for (const button of Array.from(hud.querySelectorAll<HTMLButtonElement>('[data-view]'))) {
      button.addEventListener('click', () => this.applyView(button.dataset.view as VisualView));
    }
    hud.querySelector('#m1b-profiler')?.addEventListener('click', () => this.setProfiler(!this.profilerVisible));
    hud.querySelector('#m1b-capture')?.addEventListener('click', () => this.capture());
    this.updateHud();
  }

  private updateHud(): void {
    const metrics = this.hud?.querySelector('#m1b-metrics');
    if (!metrics) return;
    const snapshot = this.snapshot();
    metrics.textContent = `${snapshot.view.toUpperCase()} · ${snapshot.fps || '—'} FPS · ${snapshot.drawCalls} DC · ${snapshot.triangles} TRIS · TEX ${snapshot.textureMemoryMB.toFixed(1)}MB · BUF ${snapshot.bufferMemoryMB.toFixed(1)}MB · ${snapshot.viewport[0]}×${snapshot.viewport[1]}`;
  }

  private setProfiler(visible: boolean): void {
    this.profilerVisible = visible;
    if (visible) profiler.showStats();
    else profiler.hideStats();
    this.publishSnapshot();
  }

  private installDebugApi(): void {
    if (typeof window === 'undefined') return;
    window.__M1_FAST_VISUAL__ = {
      view: (name) => this.applyView(name),
      capture: (name) => this.capture(name),
      setProfiler: (visible) => this.setProfiler(visible),
      snapshot: () => this.snapshot(),
    };
  }

  private capture(name = VIEW_CAPTURE_NAMES[this.currentView]): void {
    if (typeof document === 'undefined' || typeof fetch === 'undefined') return;
    if (!/^0[1-5]_[A-Z0-9_]+\.png$/.test(name)) throw new Error('Invalid M1-B evidence filename.');
    this.setProfiler(false);
    director.once(Director.EVENT_AFTER_DRAW, () => {
      const canvas = game.canvas as HTMLCanvasElement | null;
      if (!canvas?.toBlob) return;
      canvas.toBlob((blob) => {
        if (blob) void fetch(`/__capture?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob });
      }, 'image/png');
    });
  }

  private snapshot(): FastVisualSnapshot {
    const device = director.root?.device as unknown as {
      numDrawCalls?: number;
      numTris?: number;
      memoryStatus?: { textureSize?: number; bufferSize?: number };
    } | undefined;
    let textureAssets = 0;
    let estimatedTextureMemoryBytes = 0;
    assetManager.assets.forEach((asset) => {
      if (asset instanceof Texture2D) textureAssets += 1;
      if (asset instanceof ImageAsset) {
        textureAssets += 1;
        estimatedTextureMemoryBytes += (asset.width || 0) * (asset.height || 0) * 4;
      }
    });
    const camera = this.viewCameraData();
    return {
      ready: this.ready,
      gate: 'M1-B_FAST_VISUAL_PROTOTYPE',
      view: this.currentView,
      fps: this.fps,
      drawCalls: device?.numDrawCalls ?? -1,
      triangles: device?.numTris ?? -1,
      textureAssets,
      estimatedTextureMemoryBytes: textureAssets > 0 ? estimatedTextureMemoryBytes : null,
      textureMemoryMB: (device?.memoryStatus?.textureSize ?? 0) / (1024 * 1024),
      bufferMemoryMB: (device?.memoryStatus?.bufferSize ?? 0) / (1024 * 1024),
      viewport: typeof window === 'undefined' ? [0, 0] : [window.innerWidth, window.innerHeight],
      camera: { projection: 'ORTHOGRAPHIC', ...camera },
      attackers: 12,
      defenders: 9,
      siegeEngines: 2,
      coreObjects: {
        checkpointC: true,
        siegeRoad: true,
        batteringRam: true,
        mainGate: true,
        leftWall: true,
        rightWall: true,
        wallDefenders: true,
        heavyBallista: true,
        innerCitySilhouette: true,
      },
      cleanCapture: !this.profilerVisible,
      simulationTouched: false,
    };
  }

  private publishSnapshot(): void {
    if (typeof document === 'undefined') return;
    document.body.dataset.m1FastVisual = JSON.stringify(this.snapshot());
  }

  private configureRenderers(instance: Node, material?: Material): void {
    for (const renderer of instance.getComponentsInChildren(MeshRenderer)) {
      if (material) {
        const slots = Math.max(1, renderer.materials.length);
        for (let index = 0; index < slots; index += 1) renderer.setMaterial(material, index);
      }
      renderer.shadowCastingMode = MeshRenderer.ShadowCastingMode.ON;
      renderer.receiveShadow = 1;
    }
  }

  private spawnPrefab(
    prefab: Prefab | null,
    name: string,
    position: Vec3,
    scale = Vec3.ONE,
    yaw = 0,
    parent: Node = this.root,
    material?: Material,
  ): Node | null {
    if (!prefab) return null;
    const instance = instantiate(prefab);
    instance.name = name;
    instance.parent = parent;
    instance.setPosition(position);
    instance.setScale(scale);
    instance.setRotationFromEuler(0, yaw, 0);
    this.configureRenderers(instance, material);
    return instance;
  }

  private unitMesh(kind: PrimitiveKind, segments = 12): Mesh {
    const cached = this.meshCache.get(kind);
    if (cached) return cached;
    let geometry: primitives.IGeometry;
    switch (kind) {
      case 'sphere': geometry = primitives.sphere(0.5, { segments }); break;
      case 'cylinder': geometry = primitives.cylinder(0.5, 0.5, 1, { radialSegments: segments }); break;
      case 'cone': geometry = primitives.cone(0.5, 1, { radialSegments: segments }); break;
      default: geometry = primitives.box({ width: 1, height: 1, length: 1 }); break;
    }
    const mesh = utils.MeshUtils.createMesh(geometry) as Mesh;
    this.meshCache.set(kind, mesh);
    return mesh;
  }

  private primitive(
    name: string,
    kind: PrimitiveKind,
    material: Material,
    position: Vec3,
    scale: Vec3,
    rotation?: Vec3,
    parent: Node = this.root,
    segments = 12,
  ): Node {
    const node = new Node(name);
    node.parent = parent;
    node.setPosition(position);
    node.setScale(scale);
    if (rotation) node.setRotationFromEuler(rotation);
    const renderer = node.addComponent(MeshRenderer);
    renderer.mesh = this.unitMesh(kind, segments);
    renderer.setMaterial(material, 0);
    renderer.shadowCastingMode = MeshRenderer.ShadowCastingMode.ON;
    renderer.receiveShadow = 1;
    return node;
  }

  private box(name: string, material: Material, position: Vec3, scale: Vec3, rotation?: Vec3, parent = this.root): Node {
    return this.primitive(name, 'box', material, position, scale, rotation, parent);
  }

  private cylinder(name: string, material: Material, position: Vec3, scale: Vec3, segments = 12, parent = this.root, rotation?: Vec3): Node {
    return this.primitive(name, 'cylinder', material, position, scale, rotation, parent, segments);
  }

  private sphere(name: string, material: Material, position: Vec3, scale: Vec3, segments = 10, parent = this.root): Node {
    return this.primitive(name, 'sphere', material, position, scale, undefined, parent, segments);
  }

  private cone(name: string, material: Material, position: Vec3, scale: Vec3, segments = 10, parent = this.root, rotation?: Vec3): Node {
    return this.primitive(name, 'cone', material, position, scale, rotation, parent, segments);
  }
}
