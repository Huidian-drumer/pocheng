import { _decorator, Camera, Component, Director, director, game, Material, Node, resources } from 'cc';
import { CocosInputAdapter } from './adapters/CocosInputAdapter';
import type { CameraCommand, InputSink } from './adapters/PresentationTypes';
import { FIXED_STEP_SECONDS } from './core/constants';
import { Simulation } from './core/Simulation';
import type { FogState, GameCommand, Point } from './core/types';
import { CameraPresenter } from './presentation/CameraPresenter';
import { FixedStepDriver } from './presentation/FixedStepDriver';
import { M0Hud } from './presentation/M0Hud';
import { ScenePresentationAdapter } from './presentation/ScenePresentationAdapter';
import { VisibilityPresenter, type FogCounts } from './presentation/VisibilityPresenter';

const { ccclass } = _decorator;

interface M0DebugApi {
  deploy(): void;
  select(): void;
  move(): void;
  zoomIn(): void;
  zoomOut(): void;
  home(): void;
  focus(state: FogState): void;
  capture(): void;
  snapshot(): unknown;
}

const EVIDENCE_NAMES = [
  '01_COCOS_TEST_SCENE.png',
  '02_UNIT_DEPLOY.png',
  '03_UNIT_MOVE.png',
  '04_CAMERA_ZOOM.png',
  '05_VISIBILITY_VISIBLE.png',
  '06_VISIBILITY_EXPLORED.png',
  '07_VISIBILITY_UNEXPLORED.png',
  '08_WEB_BUILD.png',
] as const;

declare global {
  interface Window { __M0_SPIKE__?: M0DebugApi }
}

@ccclass('M0Bootstrap')
export class M0Bootstrap extends Component implements InputSink {
  private readonly simulation = new Simulation();
  private readonly fixedStep = new FixedStepDriver(FIXED_STEP_SECONDS);
  private previousPositions = new Map<string, Point>();
  private presentation!: ScenePresentationAdapter;
  private visibility!: VisibilityPresenter;
  private cameraPresenter!: CameraPresenter;
  private inputAdapter!: CocosInputAdapter;
  private hud!: M0Hud;
  private fixedTicks = 0;
  private lastFogCounts: FogCounts = { visible: 0, explored: 0, unexplored: 0 };
  private focusedFog: FogState | null = null;
  private captureIndex = 0;
  private statePublishElapsed = 0;

  private initialized = false;

  protected onLoad(): void {
    const scene = director.getScene();
    if (!scene) throw new Error('M0 requires an active Cocos scene.');
    const camera = scene.getChildByName('Main Camera')?.getComponent(Camera);
    if (!camera) throw new Error('M0 scene requires Main Camera.');

    resources.load('materials/m0-standard', Material, (standardError, standardBase) => {
      if (standardError || !standardBase) throw standardError ?? new Error('M0 standard material failed to load.');
      resources.load('materials/m0-fog', Material, (fogError, fogBase) => {
        if (fogError || !fogBase) throw fogError ?? new Error('M0 fog material failed to load.');
        const world = new Node('M0-World');
        world.parent = scene;
        this.presentation = new ScenePresentationAdapter(world, standardBase, fogBase);
        const fogRoot = new Node('M0-Visibility');
        fogRoot.parent = scene;
        this.visibility = new VisibilityPresenter(fogRoot, fogBase);
        this.cameraPresenter = new CameraPresenter(camera);
        this.inputAdapter = new CocosInputAdapter(camera, this);
        this.inputAdapter.attach();
        this.hud = new M0Hud();
        this.capturePreviousPositions();
        this.installDebugApi();
        this.initialized = true;
      });
    });
  }

  protected update(dt: number): void {
    if (!this.initialized) return;
    const frame = this.fixedStep.advance(dt, (step) => {
      this.capturePreviousPositions();
      this.simulation.step(step);
      this.fixedTicks += 1;
    });
    const viewState = this.simulation.getPlayerView();
    this.presentation.sync(viewState, this.previousPositions, frame.interpolationAlpha);
    this.lastFogCounts = this.visibility.update(viewState.visibility);
    this.hud.update(dt, viewState, this.lastFogCounts, this.fixedTicks, this.cameraPresenter.zoomValue(), this.focusedFog);
    this.statePublishElapsed += dt;
    if (this.statePublishElapsed >= 0.2) {
      this.statePublishElapsed = 0;
      this.publishRuntimeState();
    }
  }

  protected onDestroy(): void {
    this.inputAdapter?.detach();
    this.hud?.destroy();
    if (typeof window !== 'undefined') delete window.__M0_SPIKE__;
  }

  public sendGameCommand(command: GameCommand): void {
    this.simulation.enqueue(command);
    this.focusedFog = null;
  }

  public sendCameraCommand(command: CameraCommand): void {
    if (command.kind === 'focus-selected') {
      const state = this.simulation.getState();
      const selected = state.units.find((unit) => unit.id === state.selectedUnitId);
      if (selected) this.cameraPresenter.focus(selected.position);
      return;
    }
    if (command.kind === 'focus-visibility') {
      const sample = this.visibility.samplePoint(command.state);
      if (sample) {
        this.focusedFog = command.state;
        this.cameraPresenter.focus(sample);
      }
      return;
    }
    this.focusedFog = null;
    this.cameraPresenter.handle(command);
  }

  public requestEvidenceCapture(): void {
    if (typeof document === 'undefined' || typeof fetch === 'undefined') return;
    const name = EVIDENCE_NAMES[Math.min(this.captureIndex, EVIDENCE_NAMES.length - 1)];
    this.captureIndex += 1;
    director.once(Director.EVENT_AFTER_DRAW, () => {
      const canvas = game.canvas as HTMLCanvasElement | null;
      if (!canvas?.toBlob) return;
      canvas.toBlob((blob) => {
        if (!blob) return;
        void fetch(`/__capture?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob });
      }, 'image/png');
    });
  }

  private capturePreviousPositions(): void {
    this.previousPositions = new Map(this.simulation.getState().units.map((unit) => [unit.id, { ...unit.position }]));
  }

  private deployInfantry(): void {
    this.sendGameCommand({ kind: 'choose-deployment', unitType: 'infantry' });
    this.sendGameCommand({ kind: 'map-click', position: { x: 600, y: 585 } });
  }

  private selectInfantry(): void {
    const unit = this.simulation.getState().units.find((item) => item.faction === 'player');
    if (unit) this.sendGameCommand({ kind: 'map-click', position: { ...unit.position } });
  }

  private moveInfantry(): void {
    this.sendGameCommand({ kind: 'map-click', position: { x: 600, y: 465 } });
  }

  private installDebugApi(): void {
    if (typeof window === 'undefined') return;
    window.__M0_SPIKE__ = {
      deploy: () => this.deployInfantry(),
      select: () => this.selectInfantry(),
      move: () => this.moveInfantry(),
      zoomIn: () => this.sendCameraCommand({ kind: 'zoom', delta: -2.5 }),
      zoomOut: () => this.sendCameraCommand({ kind: 'zoom', delta: 2.5 }),
      home: () => this.sendCameraCommand({ kind: 'home' }),
      focus: (state) => this.sendCameraCommand({ kind: 'focus-visibility', state }),
      capture: () => this.requestEvidenceCapture(),
      snapshot: () => {
        const state = this.simulation.getState();
        const unit = state.units.find((item) => item.faction === 'player');
        return {
          ready: state.status === 'running',
          status: state.status,
          fixedStepMs: FIXED_STEP_SECONDS * 1000,
          fixedTicks: this.fixedTicks,
          command: state.resources.player.command,
          selectedUnitId: state.selectedUnitId,
          unit: unit ? { id: unit.id, position: { ...unit.position }, hp: unit.hp, destination: unit.destination ? { ...unit.destination } : null } : null,
          fog: { ...this.lastFogCounts },
          cameraZoom: this.cameraPresenter.zoomValue(),
          cameraCenter: this.cameraPresenter.centerValue(),
        };
      },
    };
  }

  private publishRuntimeState(): void {
    if (typeof document === 'undefined') return;
    const state = this.simulation.getState();
    const unit = state.units.find((item) => item.faction === 'player');
    document.body.dataset.m0Snapshot = JSON.stringify({
      ready: state.status === 'running',
      status: state.status,
      fixedStepMs: FIXED_STEP_SECONDS * 1000,
      fixedTicks: this.fixedTicks,
      command: state.resources.player.command,
      selectedUnitId: state.selectedUnitId,
      unit: unit ? { id: unit.id, position: unit.position, hp: unit.hp, destination: unit.destination } : null,
      fog: this.lastFogCounts,
      focusedFog: this.focusedFog,
      cameraZoom: this.cameraPresenter.zoomValue(),
      cameraCenter: this.cameraPresenter.centerValue(),
    });
  }
}
