import { Color, Mesh, MeshRenderer, Node, Vec3, primitives, utils } from 'cc';
import { visibilityStateAt } from '../core/VisibilitySystem';
import type { FogState, VisibilityState } from '../core/types';
import { simulationToWorld, WORLD_SCALE } from './CoordinateMapper';
import { translucentMaterial } from './MaterialFactory';

interface FogTile {
  node: Node;
  sample: { x: number; y: number };
  state: FogState;
}

export interface FogCounts {
  visible: number;
  explored: number;
  unexplored: number;
}

export class VisibilityPresenter {
  private readonly tiles: FogTile[] = [];
  private readonly exploredMaterial;
  private readonly unexploredMaterial;

  constructor(parent: Node, fogMaterialBase: import('cc').Material) {
    this.exploredMaterial = translucentMaterial(fogMaterialBase, 'Fog-Explored', new Color(172, 186, 181, 82));
    this.unexploredMaterial = translucentMaterial(fogMaterialBase, 'Fog-Unexplored', new Color(196, 207, 211, 172));
    const columns = 24;
    const rows = 14;
    const cellWidth = 1200 / columns;
    const cellHeight = 675 / rows;
    const mesh = utils.MeshUtils.createMesh(primitives.box({
      width: cellWidth * WORLD_SCALE * 0.985,
      height: 0.035,
      length: cellHeight * WORLD_SCALE * 0.985,
    })) as Mesh;

    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const sample = { x: (column + 0.5) * cellWidth, y: (row + 0.5) * cellHeight };
        const node = new Node(`Fog-${column}-${row}`);
        node.parent = parent;
        const position = simulationToWorld(sample, 0.075);
        node.setPosition(position);
        const renderer = node.addComponent(MeshRenderer);
        renderer.mesh = mesh;
        renderer.setMaterial(this.unexploredMaterial, 0);
        this.tiles.push({ node, sample, state: 'unexplored' });
      }
    }
  }

  public update(visibility: VisibilityState): FogCounts {
    const counts: FogCounts = { visible: 0, explored: 0, unexplored: 0 };
    for (const tile of this.tiles) {
      const state = visibilityStateAt(visibility, tile.sample);
      counts[state] += 1;
      if (state === tile.state && (state !== 'visible' || !tile.node.active)) continue;
      tile.state = state;
      tile.node.active = state !== 'visible';
      if (state !== 'visible') {
        const renderer = tile.node.getComponent(MeshRenderer);
        renderer?.setMaterial(state === 'explored' ? this.exploredMaterial : this.unexploredMaterial, 0);
      }
    }
    return counts;
  }

  public samplePoint(state: FogState): { x: number; y: number } | null {
    const candidates = this.tiles.filter((tile) => tile.state === state);
    if (candidates.length === 0) return null;
    const center = new Vec3();
    return candidates.sort((a, b) => {
      const aw = simulationToWorld(a.sample);
      const bw = simulationToWorld(b.sample);
      return Vec3.distance(aw, center) - Vec3.distance(bw, center);
    })[0].sample;
  }
}
