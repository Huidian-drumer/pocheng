import { FIXED_STEP_SECONDS } from '../game/constants';
import { CameraController, type CameraCommand } from '../camera/CameraController';
import { EnemyController } from '../game/EnemyController';
import { Simulation } from '../game/Simulation';
import type { GameCommand } from '../game/types';
import type { InputAdapter } from '../input/InputAdapter';
import type { PlatformAdapter } from '../platform/PlatformAdapter';
import { CanvasRenderer } from '../render/CanvasRenderer';
import { GameHud } from '../ui/GameHud';

const FIXED_STEP_MS = FIXED_STEP_SECONDS * 1000;
const MAX_FRAME_MS = 250;

export class GameRuntime {
  private readonly simulation = new Simulation();
  private readonly enemyController = new EnemyController();
  private readonly camera = new CameraController();
  private frameHandle: number | null = null;
  private previousTime = 0;
  private accumulator = 0;
  private paused = false;
  private disconnectInput: (() => void) | null = null;
  private disconnectVisibility: (() => void) | null = null;

  constructor(
    private readonly platform: PlatformAdapter,
    private readonly input: InputAdapter,
    private readonly renderer: CanvasRenderer,
    private readonly hud: GameHud,
  ) {}

  public start(): void {
    this.disconnectInput = this.input.connect(
      (command) => this.dispatch(command),
      (command) => this.dispatchCamera(command),
      () => this.camera.getState(),
    );
    this.disconnectVisibility = this.platform.onVisibilityChange((visible) => {
      this.paused = !visible;
      this.previousTime = this.platform.now();
      this.accumulator = 0;
    });
    this.previousTime = this.platform.now();
    this.hud.render(this.simulation.getPlayerView());
    this.camera.update(this.simulation.getPlayerView());
    this.renderer.render(this.simulation.getPlayerView(), [], this.camera.getState());
    this.frameHandle = this.platform.requestFrame(this.frame);
  }

  public stop(): void {
    if (this.frameHandle !== null) {
      this.platform.cancelFrame(this.frameHandle);
      this.frameHandle = null;
    }
    this.disconnectInput?.();
    this.disconnectVisibility?.();
  }

  private readonly dispatch = (command: GameCommand): void => {
    this.simulation.enqueue(command);
  };

  private readonly dispatchCamera = (command: CameraCommand): void => {
    this.camera.handle(command, this.simulation.getPlayerView());
  };

  private readonly frame = (now: number): void => {
    const frameDuration = Math.min(MAX_FRAME_MS, Math.max(0, now - this.previousTime));
    this.previousTime = now;

    if (!this.paused) {
      this.accumulator += frameDuration;
      while (this.accumulator >= FIXED_STEP_MS) {
        this.enemyController.update(this.simulation.getObservation('enemy'), this.dispatch);
        this.simulation.step(FIXED_STEP_SECONDS);
        this.accumulator -= FIXED_STEP_MS;
      }
    }

    const state = this.simulation.getPlayerView();
    this.camera.update(state);
    this.renderer.render(state, this.simulation.drainEvents('player'), this.camera.getState());
    this.hud.render(state);
    this.frameHandle = this.platform.requestFrame(this.frame);
  };
}
