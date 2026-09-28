import './g2-debug.css';
import {
  normalizeWorldTapIntent,
  type PlayerCommandMode,
  type PlayerIntent,
} from '../game/g1/inputIntents';
import { PlayerController } from '../game/g1/PlayerController';
import type { CommandResult, GameplayCommand } from '../game/g1/types';
import { FRONTIER_VILLAGE_MAP } from '../game/g2/FrontierVillageMap';
import { FrontierVillageSimulation } from '../game/g2/FrontierVillageSimulation';
import type {
  FrontierVillageHalfConfig,
  FrontierVillageSnapshot,
  ObjectiveObservationView,
  RallyId,
} from '../game/g2/types';
import {
  G2DebugRenderer,
  type G2DebugSceneView,
  type G2EvidenceScenario,
} from './G2DebugRenderer';

const MAX_FRAME_MS = 250;
const FIXED_STEP_SECONDS = 0.05;
const OBSERVER_FACTION = 'BLUE' as const;

const SCENARIOS: Readonly<Record<G2EvidenceScenario, {
  title: string;
  note: string;
  filename: string;
  primaryRally: RallyId;
  secondaryRally: RallyId;
}>> = Object.freeze({
  OVERVIEW: {
    title: 'CENTRAL VILLAGE · FOUR RALLY OVERVIEW',
    note: 'Asymmetric fortified village · public objectives · fixed world north',
    filename: '01_CENTRAL_VILLAGE_OVERVIEW.png',
    primaryRally: 'NORTH_RALLY',
    secondaryRally: 'WEST_RALLY',
  },
  NORTH_WEST: {
    title: 'ATTACK CONFIG · NORTH + WEST',
    note: 'NORTH Primary · WEST Secondary · EAST/SOUTH inactive',
    filename: '02_NORTH_WEST_ATTACK_CONFIG.png',
    primaryRally: 'NORTH_RALLY',
    secondaryRally: 'WEST_RALLY',
  },
  SECONDARY_CONTESTED: {
    title: 'SECONDARY OBJECTIVE · CONTESTED',
    note: 'Move orders produced progress before RED entered the zone',
    filename: '03_SECONDARY_CAPTURE_CONTESTED.png',
    primaryRally: 'NORTH_RALLY',
    secondaryRally: 'WEST_RALLY',
  },
  COMMAND_CAPTURING: {
    title: 'PRIMARY OBJECTIVE · COMMAND CAPTURING',
    note: 'Paused runtime state · resume to continue toward CORE_SUCCESS',
    filename: '04_COMMAND_CAPTURE.png',
    primaryRally: 'NORTH_RALLY',
    secondaryRally: 'WEST_RALLY',
  },
  ALT_EAST_SOUTH: {
    title: 'ALTERNATE ATTACK CONFIG · EAST + SOUTH',
    note: 'EAST Primary · SOUTH Secondary · unchanged map orientation',
    filename: '05_ALT_RALLY_CONFIG.png',
    primaryRally: 'EAST_RALLY',
    secondaryRally: 'SOUTH_RALLY',
  },
});

const SCENARIO_ORDER: readonly G2EvidenceScenario[] = [
  'OVERVIEW',
  'NORTH_WEST',
  'SECONDARY_CONTESTED',
  'COMMAND_CAPTURING',
  'ALT_EAST_SOUTH',
];

export interface G2DebugEvidenceState {
  readonly scenario: G2EvidenceScenario;
  readonly evidenceFilename: string;
  readonly canvasWidth: 1280;
  readonly canvasHeight: 720;
  readonly paused: boolean;
  readonly selectedSquadId: string | null;
  readonly commandMode: PlayerCommandMode;
  readonly primaryRally: RallyId;
  readonly secondaryRally: RallyId;
  readonly objectiveSummary: readonly {
    readonly id: string;
    readonly owner: string;
    readonly status: string;
    readonly progress: number;
    readonly contested: boolean;
  }[];
}

export interface G2DebugApi {
  getScenario(): G2EvidenceScenario;
  getSnapshot(): Readonly<FrontierVillageSnapshot>;
  getObservation(): Readonly<ObjectiveObservationView>;
  getEvidenceState(): Readonly<G2DebugEvidenceState>;
  getInteractionState(): ReturnType<PlayerController['getInteractionState']>;
  setScenario(scenario: G2EvidenceScenario): void;
  sendIntent(intent: PlayerIntent): void;
  step(ticks?: number): void;
  setPaused(paused: boolean): void;
  exportCurrent(): void;
}

declare global {
  interface Window {
    __G2_DEBUG__?: Readonly<G2DebugApi>;
  }
}

export function startG2DebugApp(host: HTMLElement): () => void {
  const app = new G2DebugApp(host);
  app.start();
  return () => app.dispose();
}

class G2DebugApp {
  private readonly shell: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: G2DebugRenderer;
  private readonly scenarioButtons: HTMLButtonElement[];
  private readonly modeButtons: HTMLButtonElement[];
  private readonly pauseButton: HTMLButtonElement;
  private readonly statusElement: HTMLElement;
  private simulation!: FrontierVillageSimulation;
  private controller!: PlayerController;
  private scenario: G2EvidenceScenario = 'OVERVIEW';
  private paused = false;
  private lastResult: CommandResult | null = null;
  private animationFrame: number | null = null;
  private previousFrameTime = 0;
  private accumulatorMs = 0;
  private disposed = false;
  private pointerDown: { id: number; x: number; y: number } | null = null;
  private prepSequence = 0;

  public constructor(private readonly host: HTMLElement) {
    this.shell = this.createShell();
    this.canvas = this.required<HTMLCanvasElement>('[data-g2-canvas]');
    this.renderer = new G2DebugRenderer(this.canvas);
    this.scenarioButtons = [...this.shell.querySelectorAll<HTMLButtonElement>('[data-g2-scenario]')];
    this.modeButtons = [...this.shell.querySelectorAll<HTMLButtonElement>('[data-g2-mode]')];
    this.pauseButton = this.required<HTMLButtonElement>('[data-g2-action="PAUSE"]');
    this.statusElement = this.required('[data-g2-status]');
    this.loadScenario('OVERVIEW');
  }

  public start(): void {
    document.title = 'Strategy Defense · G2 Central Village Objective Capture';
    this.host.replaceChildren(this.shell);
    this.connectInputs();
    this.previousFrameTime = performance.now();
    this.animationFrame = window.requestAnimationFrame(this.frame);
    const api: G2DebugApi = {
      getScenario: () => this.scenario,
      getSnapshot: () => this.simulation.getSnapshot(),
      getObservation: () => this.simulation.getObservation(OBSERVER_FACTION),
      getEvidenceState: () => this.getEvidenceState(),
      getInteractionState: () => this.controller.getInteractionState(),
      setScenario: (scenario) => this.loadScenario(scenario),
      sendIntent: (intent) => this.dispatchIntent(intent),
      step: (ticks = 1) => this.advanceTicks(ticks),
      setPaused: (paused) => {
        this.paused = paused;
        this.render();
      },
      exportCurrent: () => this.exportEvidence(),
    };
    window.__G2_DEBUG__ = Object.freeze(api);
    this.render();
  }

  public dispose(): void {
    this.disposed = true;
    if (this.animationFrame !== null) window.cancelAnimationFrame(this.animationFrame);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.shell.removeEventListener('click', this.onButtonClick);
    window.removeEventListener('keydown', this.onKeyDown);
    if (window.__G2_DEBUG__) delete window.__G2_DEBUG__;
  }

  private connectInputs(): void {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.shell.addEventListener('click', this.onButtonClick);
    window.addEventListener('keydown', this.onKeyDown);
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || !this.renderer.containsClientPoint(event.clientX, event.clientY)) return;
    event.preventDefault();
    this.pointerDown = { id: event.pointerId, x: event.clientX, y: event.clientY };
    this.canvas.setPointerCapture(event.pointerId);
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.pointerDown || this.pointerDown.id !== event.pointerId) return;
    event.preventDefault();
    const movement = Math.hypot(event.clientX - this.pointerDown.x, event.clientY - this.pointerDown.y);
    this.pointerDown = null;
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    if (movement > 8 || !this.renderer.containsClientPoint(event.clientX, event.clientY)) return;
    this.dispatchIntent(normalizeWorldTapIntent(
      event,
      (clientX, clientY) => this.renderer.clientToWorld(clientX, clientY),
    ));
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (this.pointerDown?.id === event.pointerId) this.pointerDown = null;
  };

  private readonly onButtonClick = (event: MouseEvent): void => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button');
    if (!button || !this.shell.contains(button)) return;
    const scenario = button.dataset.g2Scenario as G2EvidenceScenario | undefined;
    if (scenario) this.loadScenario(scenario);
    const mode = button.dataset.g2Mode as PlayerCommandMode | undefined;
    if (mode) this.dispatchIntent({ kind: 'SET_MODE', mode });
    const action = button.dataset.g2Action;
    if (action === 'HOLD') this.dispatchIntent({ kind: 'ISSUE_HOLD' });
    if (action === 'RETREAT') this.dispatchIntent({ kind: 'ISSUE_RETREAT' });
    if (action === 'RESET') this.loadScenario(this.scenario);
    if (action === 'PAUSE') {
      this.paused = !this.paused;
      this.render();
    }
    if (action === 'STEP') this.advanceTicks(1);
    if (action === 'EXPORT') this.exportEvidence();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.altKey && /^[1-5]$/.test(event.key)) {
      const scenario = SCENARIO_ORDER[Number(event.key) - 1];
      if (scenario) this.loadScenario(scenario);
      event.preventDefault();
      return;
    }
    if (event.key === '1') this.dispatchIntent({ kind: 'SET_MODE', mode: 'SELECT' });
    if (event.key === '2') this.dispatchIntent({ kind: 'SET_MODE', mode: 'MOVE' });
    if (event.key === '3') this.dispatchIntent({ kind: 'SET_MODE', mode: 'ATTACK' });
    if (event.key.toLowerCase() === 'h') this.dispatchIntent({ kind: 'ISSUE_HOLD' });
    if (event.key.toLowerCase() === 'r' && !event.ctrlKey && !event.metaKey) this.dispatchIntent({ kind: 'ISSUE_RETREAT' });
    if (event.key.toLowerCase() === 'e') this.exportEvidence();
    if (event.key === ' ') {
      this.paused = !this.paused;
      this.render();
      event.preventDefault();
    }
    if (event.key === '.') this.advanceTicks(1);
    if (event.key === 'Escape') this.loadScenario(this.scenario);
  };

  private readonly frame = (now: number): void => {
    if (this.disposed) return;
    const deltaMs = Math.min(MAX_FRAME_MS, Math.max(0, now - this.previousFrameTime));
    this.previousFrameTime = now;
    if (!this.paused) {
      this.accumulatorMs += deltaMs;
      while (this.accumulatorMs >= FIXED_STEP_SECONDS * 1000) {
        this.advanceTicks(1, false);
        this.accumulatorMs -= FIXED_STEP_SECONDS * 1000;
      }
    }
    this.render();
    this.animationFrame = window.requestAnimationFrame(this.frame);
  };

  private loadScenario(scenario: G2EvidenceScenario): void {
    if (!SCENARIOS[scenario]) throw new RangeError(`Unknown G2 evidence scenario: ${scenario}`);
    this.scenario = scenario;
    const definition = SCENARIOS[scenario];
    const config: FrontierVillageHalfConfig = {
      attackerFaction: 'BLUE',
      defenderFaction: 'RED',
      primaryRally: definition.primaryRally,
      secondaryRally: definition.secondaryRally,
    };
    this.simulation = new FrontierVillageSimulation(config);
    this.lastResult = null;
    this.accumulatorMs = 0;
    this.prepareScenario(scenario);
    this.simulation.drainCommandResults();
    this.controller = new PlayerController(
      this.simulation.createCommandPort('local-player'),
      () => this.simulation.getControlSnapshot(),
      () => this.loadScenario(this.scenario),
    );
    this.paused = scenario === 'SECONDARY_CONTESTED' || scenario === 'COMMAND_CAPTURING';
    this.previousFrameTime = performance.now();
    if (this.canvas) this.render();
  }

  private prepareScenario(scenario: G2EvidenceScenario): void {
    if (scenario === 'NORTH_WEST') {
      const bluePort = this.simulation.createCommandPort('local-player');
      this.issuePrep(bluePort, {
        kind: 'MOVE',
        squadId: 'blue-archer-secondary',
        target: { x: 410, y: 635 },
      });
      this.advancePrepTicks(34);
      return;
    }
    if (scenario === 'SECONDARY_CONTESTED') {
      this.prepareSecondaryContested();
      return;
    }
    if (scenario === 'COMMAND_CAPTURING') this.prepareCommandCapturing();
  }

  private prepareSecondaryContested(): void {
    const bluePort = this.simulation.createCommandPort('local-player');
    const redPort = this.simulation.createCommandPort('ai-static-test-controller');
    const barracks = FRONTIER_VILLAGE_MAP.objectives.BARRACKS;
    this.issuePrep(bluePort, {
      kind: 'MOVE',
      squadId: 'blue-infantry-primary',
      target: { ...barracks.position },
    });
    this.advancePrepUntil(() => this.objectiveProgress('BARRACKS') >= 0.3, 520);
    this.issuePrep(redPort, {
      kind: 'MOVE',
      squadId: 'red-infantry-barracks',
      target: { x: barracks.position.x + 29, y: barracks.position.y },
    });
    this.advancePrepUntil(() => this.objectiveContested('BARRACKS'), 120);
  }

  private prepareCommandCapturing(): void {
    const bluePort = this.simulation.createCommandPort('local-player');
    const command = FRONTIER_VILLAGE_MAP.objectives.COMMAND;
    this.issuePrep(bluePort, {
      kind: 'MOVE',
      squadId: 'blue-infantry-primary',
      target: { ...command.position },
    });
    this.advancePrepUntil(() => this.objectiveProgress('COMMAND') >= 0.42, 700);
  }

  private issuePrep(
    port: ReturnType<FrontierVillageSimulation['createCommandPort']>,
    command: GameplayCommand,
  ): void {
    this.prepSequence += 1;
    port.issue(`g2-prep-${this.prepSequence}`, command);
  }

  private advancePrepUntil(predicate: () => boolean, maxTicks: number): void {
    for (let tick = 0; tick < maxTicks && !predicate(); tick += 1) this.simulation.step(FIXED_STEP_SECONDS);
    if (!predicate()) throw new Error(`G2 evidence setup did not reach ${this.scenario} within ${maxTicks} fixed steps.`);
  }

  private advancePrepTicks(ticks: number): void {
    for (let tick = 0; tick < ticks; tick += 1) this.simulation.step(FIXED_STEP_SECONDS);
  }

  private objectiveProgress(id: 'BARRACKS' | 'COMMAND'): number {
    return this.simulation.getSnapshot().objectives.find((objective) => objective.id === id)?.captureProgress ?? 0;
  }

  private objectiveContested(id: 'BARRACKS'): boolean {
    return this.simulation.getSnapshot().objectives.find((objective) => objective.id === id)?.contested ?? false;
  }

  private dispatchIntent(intent: PlayerIntent): void {
    const immediate = this.controller.handleIntent(intent);
    if (immediate) this.lastResult = immediate;
    if (this.paused) this.advanceTicks(1, false);
    this.render();
  }

  private advanceTicks(ticks = 1, shouldRender = true): void {
    const safeTicks = Math.max(0, Math.min(1_000, Math.trunc(ticks)));
    for (let index = 0; index < safeTicks; index += 1) {
      this.simulation.step(FIXED_STEP_SECONDS);
      const results = this.simulation.drainCommandResults();
      if (results.length > 0) {
        this.controller.consumeResults(results);
        this.lastResult = results.at(-1) ?? this.lastResult;
      }
    }
    if (shouldRender) this.render();
  }

  private render(): void {
    if (!this.renderer || !this.simulation || !this.controller) return;
    const definition = SCENARIOS[this.scenario];
    const interaction = this.controller.getInteractionState();
    const view: G2DebugSceneView = {
      scenario: this.scenario,
      scenarioTitle: definition.title,
      scenarioNote: definition.note,
      paused: this.paused,
      map: FRONTIER_VILLAGE_MAP,
      snapshot: this.simulation.getSnapshot(),
      observation: this.simulation.getObservation(OBSERVER_FACTION),
      selectedSquadId: interaction.selectedSquadId,
      commandMode: interaction.mode,
      lastResult: this.lastResult
        ? {
          accepted: this.lastResult.accepted,
          reasonCode: this.lastResult.reasonCode,
          appliedTick: this.lastResult.appliedTick,
        }
        : null,
    };
    this.renderer.render(view);
    this.canvas.dataset.scenario = this.scenario;
    this.canvas.dataset.paused = this.paused ? 'true' : 'false';
    this.canvas.dataset.halfStatus = view.snapshot.halfStatus;
    this.scenarioButtons.forEach((button) => button.classList.toggle('active', button.dataset.g2Scenario === this.scenario));
    this.modeButtons.forEach((button) => button.classList.toggle('active', button.dataset.g2Mode === interaction.mode));
    this.pauseButton.textContent = this.paused ? 'RUN [SPACE]' : 'PAUSE [SPACE]';
    const highlighted = view.snapshot.objectives.find((objective) => objective.contested || objective.captureProgress > 0);
    this.statusElement.textContent = highlighted
      ? `${highlighted.id} · ${highlighted.status} · ${(highlighted.captureProgress * 100).toFixed(0)}%`
      : `${view.snapshot.config.primaryRally.replace('_RALLY', '')} + ${view.snapshot.config.secondaryRally.replace('_RALLY', '')}`;
  }

  private getEvidenceState(): Readonly<G2DebugEvidenceState> {
    const snapshot = this.simulation.getSnapshot();
    const interaction = this.controller.getInteractionState();
    return deepFreeze({
      scenario: this.scenario,
      evidenceFilename: SCENARIOS[this.scenario].filename,
      canvasWidth: 1280 as const,
      canvasHeight: 720 as const,
      paused: this.paused,
      selectedSquadId: interaction.selectedSquadId,
      commandMode: interaction.mode,
      primaryRally: snapshot.config.primaryRally,
      secondaryRally: snapshot.config.secondaryRally,
      objectiveSummary: snapshot.objectives.map((objective) => ({
        id: objective.id,
        owner: objective.owner,
        status: objective.status,
        progress: objective.captureProgress,
        contested: objective.contested,
      })),
    });
  }

  private exportEvidence(): void {
    const filename = SCENARIOS[this.scenario].filename;
    this.canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.hidden = true;
      anchor.dataset.testid = 'g2-evidence-download';
      this.shell.append(anchor);
      anchor.click();
      window.setTimeout(() => {
        anchor.remove();
        URL.revokeObjectURL(url);
      }, 0);
    }, 'image/png');
  }

  private createShell(): HTMLElement {
    const shell = document.createElement('main');
    shell.className = 'g2-debug-shell';
    shell.dataset.testid = 'g2-debug-app';
    shell.innerHTML = `
      <section class="g2-debug-stage">
        <canvas data-g2-canvas data-testid="g2-canvas" width="1280" height="720" aria-label="G2 Central Village Objective Capture debug presentation"></canvas>
      </section>
      <nav class="g2-debug-toolbar" aria-label="G2 debug presentation controls">
        <div class="g2-debug-toolbar-group g2-debug-scenarios">
          <button type="button" data-g2-scenario="OVERVIEW" data-testid="g2-overview">OVERVIEW <small>ALT+1</small></button>
          <button type="button" data-g2-scenario="NORTH_WEST" data-testid="g2-north-west">N + W <small>ALT+2</small></button>
          <button type="button" data-g2-scenario="SECONDARY_CONTESTED" data-testid="g2-contested">CONTESTED <small>ALT+3</small></button>
          <button type="button" data-g2-scenario="COMMAND_CAPTURING" data-testid="g2-command">COMMAND <small>ALT+4</small></button>
          <button type="button" data-g2-scenario="ALT_EAST_SOUTH" data-testid="g2-alt">E + S <small>ALT+5</small></button>
        </div>
        <div class="g2-debug-toolbar-group g2-debug-orders">
          <button type="button" data-g2-mode="SELECT">SELECT <small>1</small></button>
          <button type="button" data-g2-mode="MOVE">MOVE <small>2</small></button>
          <button type="button" data-g2-mode="ATTACK">ATTACK <small>3</small></button>
          <button type="button" data-g2-action="HOLD">HOLD <small>H</small></button>
          <button type="button" data-g2-action="RETREAT">RETREAT <small>R</small></button>
        </div>
        <div class="g2-debug-toolbar-group g2-debug-runtime">
          <output data-g2-status>READY</output>
          <button type="button" data-g2-action="PAUSE" data-testid="g2-pause">PAUSE [SPACE]</button>
          <button type="button" data-g2-action="STEP">STEP [. ]</button>
          <button type="button" data-g2-action="EXPORT" data-testid="g2-export">SAVE PNG [E]</button>
          <button type="button" data-g2-action="RESET">RESET [ESC]</button>
        </div>
      </nav>`;
    return shell;
  }

  private required<T extends Element = HTMLElement>(selector: string): T {
    const element = this.shell.querySelector<T>(selector);
    if (!element) throw new Error(`G2 debug element not found: ${selector}`);
    return element;
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
