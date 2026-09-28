import type { BattleViewState, SimulationEvent } from '../game/types';
import type { CameraState } from '../camera/CameraController';
import { WorldRenderer } from './world/WorldRenderer';

/** Browser-facing Canvas boundary; all world construction lives in render/world. */
export class CanvasRenderer {
  private readonly world: WorldRenderer;

  constructor(canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D context is unavailable.');
    this.world = new WorldRenderer(context);
  }

  public render(state: Readonly<BattleViewState>, events: SimulationEvent[], camera: Readonly<CameraState>): void {
    this.world.render(state, events, camera);
  }
}
