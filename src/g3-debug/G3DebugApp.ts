import './g3-debug.css';
import type { ActorBoundCommandPort } from '../game/g1/ControlSimulation';
import {
  normalizeWorldTapIntent,
  type PlayerCommandMode,
  type PlayerIntent,
} from '../game/g1/inputIntents';
import { PlayerController } from '../game/g1/PlayerController';
import type { CommandReasonCode, CommandResult, GameplayCommand } from '../game/g1/types';
import { FRONTIER_VILLAGE_MAP } from '../game/g2/FrontierVillageMap';
import type { FrontierVillageSnapshot, ObjectiveObservationView } from '../game/g2/types';
import { G3_DEFAULT_NORTH_WEST_CONFIG } from '../game/g3/G3DefenseConfig';
import { G3DefenseRuntime } from '../game/g3/G3DefenseRuntime';
import type {
  DefenseAIObservationView,
  G3CommandResult,
  G3DebugView,
  G3TraceEvent,
} from '../game/g3/types';
import {
  G3DebugRenderer,
  type G3DebugSceneView,
  type G3EvidenceScenario,
} from './G3DebugRenderer';

const FIXED_STEP_SECONDS = 0.05;
const MAX_FRAME_MS = 250;

const SCENARIOS: Readonly<Record<G3EvidenceScenario, {
  title: string;
  note: string;
  filename: string;
}>> = Object.freeze({
  IDLE: {
    title: 'AI DEFENSE · IDLE POSTURE',
    note: 'Five objective garrisons · two-squad central reserve · zero hidden-enemy threat',
    filename: '01_AI_DEFENSE_IDLE.png',
  },
  NORTH_RESPONSE: {
    title: 'OBSERVED NORTH PRESSURE · RESERVE RESPONSE',
    note: 'Legal RED observation drives threat → decision → GameplayCommand → movement',
    filename: '02_AI_RESERVE_RESPONDS_NORTH.png',
  },
  SECONDARY_LOST: {
    title: 'SECONDARY LOST · SELECTIVE REDEPLOY',
    note: 'Barracks ownership changes through capture Simulation; AI recaptures or falls back',
    filename: '03_AI_SECONDARY_LOST_REDEPLOY.png',
  },
  COMMAND_CRITICAL: {
    title: 'COMMAND CRITICAL · EMERGENCY DEFENSE',
    note: 'Public capture pressure at or above 50% overrides normal commitment',
    filename: '04_AI_COMMAND_CRITICAL.png',
  },
  REINFORCEMENT: {
    title: 'SUPPLY REINFORCEMENT · ATOMIC AUTHORITY',
    note: 'Pool + CP + safety + cooldown validated before physical Supply Area spawn',
    filename: '05_AI_REINFORCEMENT.png',
  },
  BOUNDED_PURSUIT: {
    title: 'BOUNDED PURSUIT · RETURN HOME',
    note: 'Tactical controller stops pursuit by visibility, 140u leash, 3s timer or Rally protection',
    filename: '06_AI_BOUNDED_PURSUIT.png',
  },
});

const SCENARIO_ORDER: readonly G3EvidenceScenario[] = [
  'IDLE',
  'NORTH_RESPONSE',
  'SECONDARY_LOST',
  'COMMAND_CRITICAL',
  'REINFORCEMENT',
  'BOUNDED_PURSUIT',
];

export interface G3DebugEvidenceState {
  readonly scenario: G3EvidenceScenario;
  readonly evidenceFilename: string;
  readonly canvasWidth: 1280;
  readonly canvasHeight: 720;
  readonly paused: boolean;
  readonly preparationOutcome: string;
  readonly selectedSquadId: string | null;
  readonly commandMode: PlayerCommandMode;
  readonly visibleBlueToAI: number;
  readonly decisionPriority: string;
  readonly commandCritical: boolean;
  readonly secondaryLost: boolean;
  readonly reinforcementSpawned: boolean;
  readonly pursuitEnded: boolean;
  readonly traceEventCount: number;
}

export interface G3DebugApi {
  setScenario(scenario: G3EvidenceScenario): void;
  step(ticks?: number): void;
  setPaused(paused: boolean): void;
  getSnapshot(): Readonly<FrontierVillageSnapshot>;
  getObservation(): Readonly<DefenseAIObservationView>;
  getAIDebugView(): Readonly<G3DebugView>;
  getRuntimeTrace(): readonly G3TraceEvent[];
  getEvidenceState(): Readonly<G3DebugEvidenceState>;
  exportCurrent(): void;
  exportTrace(): void;
}

declare global {
  interface Window {
    __G3_DEBUG__?: Readonly<G3DebugApi>;
  }
}

export function startG3DebugApp(host: HTMLElement): () => void {
  const app = new G3DebugApp(host);
  app.start();
  return () => app.dispose();
}

class G3DebugApp {
  private readonly shell: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: G3DebugRenderer;
  private readonly scenarioButtons: HTMLButtonElement[];
  private readonly modeButtons: HTMLButtonElement[];
  private readonly pauseButton: HTMLButtonElement;
  private readonly statusElement: HTMLElement;
  private runtime!: G3DefenseRuntime;
  private controller!: PlayerController;
  private scenario: G3EvidenceScenario = 'IDLE';
  private paused = true;
  private preparationOutcome = 'NOT_PREPARED';
  private lastResult: G3CommandResult | null = null;
  private animationFrame: number | null = null;
  private previousFrameTime = 0;
  private accumulatorMs = 0;
  private disposed = false;
  private pointerDown: { id: number; x: number; y: number } | null = null;
  private prepSequence = 0;

  public constructor(private readonly host: HTMLElement) {
    this.shell = this.createShell();
    this.canvas = this.required<HTMLCanvasElement>('[data-g3-canvas]');
    this.renderer = new G3DebugRenderer(this.canvas);
    this.scenarioButtons = [...this.shell.querySelectorAll<HTMLButtonElement>('[data-g3-scenario]')];
    this.modeButtons = [...this.shell.querySelectorAll<HTMLButtonElement>('[data-g3-mode]')];
    this.pauseButton = this.required<HTMLButtonElement>('[data-g3-action="PAUSE"]');
    this.statusElement = this.required('[data-g3-status]');
    this.loadScenario('IDLE');
  }

  public start(): void {
    document.title = 'Strategy Defense · G3 AI Defense V0';
    this.host.replaceChildren(this.shell);
    this.connectInputs();
    this.previousFrameTime = performance.now();
    this.animationFrame = window.requestAnimationFrame(this.frame);
    window.__G3_DEBUG__ = Object.freeze({
      setScenario: (scenario) => this.loadScenario(scenario),
      step: (ticks = 1) => this.advanceTicks(ticks),
      setPaused: (paused) => { this.paused = paused; this.render(); },
      getSnapshot: () => this.runtime.getSnapshot(),
      getObservation: () => this.runtime.getDefenseAIObservation(),
      getAIDebugView: () => this.runtime.getAIDebugView(),
      getRuntimeTrace: () => this.runtime.getRuntimeTrace(),
      getEvidenceState: () => this.getEvidenceState(),
      exportCurrent: () => this.exportEvidence(),
      exportTrace: () => this.exportRuntimeTrace(),
    } satisfies G3DebugApi);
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
    if (window.__G3_DEBUG__) delete window.__G3_DEBUG__;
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
    const scenario = button.dataset.g3Scenario as G3EvidenceScenario | undefined;
    if (scenario) this.loadScenario(scenario);
    const mode = button.dataset.g3Mode as PlayerCommandMode | undefined;
    if (mode) this.dispatchIntent({ kind: 'SET_MODE', mode });
    const action = button.dataset.g3Action;
    if (action === 'HOLD') this.dispatchIntent({ kind: 'ISSUE_HOLD' });
    if (action === 'RETREAT') this.dispatchIntent({ kind: 'ISSUE_RETREAT' });
    if (action === 'PAUSE') { this.paused = !this.paused; this.render(); }
    if (action === 'STEP') this.advanceTicks(1);
    if (action === 'EXPORT') this.exportEvidence();
    if (action === 'TRACE') this.exportRuntimeTrace();
    if (action === 'RESET') this.loadScenario(this.scenario);
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.altKey && /^[1-6]$/.test(event.key)) {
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
    if (event.key.toLowerCase() === 't') this.exportRuntimeTrace();
    if (event.key === ' ') { this.paused = !this.paused; this.render(); event.preventDefault(); }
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

  private loadScenario(scenario: G3EvidenceScenario): void {
    if (!SCENARIOS[scenario]) throw new RangeError(`Unknown G3 evidence scenario: ${scenario}`);
    this.scenario = scenario;
    this.runtime = new G3DefenseRuntime({ config: G3_DEFAULT_NORTH_WEST_CONFIG });
    this.lastResult = null;
    this.accumulatorMs = 0;
    this.prepSequence = 0;
    this.preparationOutcome = 'PREPARING';
    this.prepareScenario(scenario);
    this.runtime.drainCommandResults();
    this.controller = new PlayerController(
      this.createPlayerPortAdapter(),
      () => this.runtime.getSnapshot().control,
      () => this.loadScenario(this.scenario),
    );
    this.paused = true;
    this.previousFrameTime = performance.now();
    if (this.canvas) this.render();
  }

  private prepareScenario(scenario: G3EvidenceScenario): void {
    if (scenario === 'IDLE') {
      this.advancePrepUntil(() => this.runtime.getAIDebugView().lastDecision?.priority === 'IDLE', 40);
      this.preparationOutcome = 'IDLE_GARRISON_AND_RESERVE_READY';
      return;
    }
    if (scenario === 'NORTH_RESPONSE') {
      this.moveAllBlue({ x: 650, y: 255 }, 'north-pressure');
      const reached = this.advancePrepUntil(() => {
        const debug = this.runtime.getAIDebugView();
        return debug.lastDecision?.objectiveId === 'BARRACKS'
          && debug.assignments.some((assignment) => assignment.postId === 'CENTRAL_RESERVE'
            && (assignment.kind === 'BOUNDED_PURSUIT' || assignment.kind === 'RESPOND'));
      }, 360);
      if (reached) this.advancePrepTicks(10);
      this.preparationOutcome = reached ? 'NORTH_THREAT_AND_RESERVE_RESPONSE_READY' : 'NORTH_RESPONSE_TIMEOUT';
      return;
    }
    if (scenario === 'SECONDARY_LOST') {
      // >1 intentionally means ownership, rather than a 99% pre-capture frame,
      // is the only successful exit for this evidence scenario.
      this.prepareObjectivePressure('BARRACKS', 1.01, 1_400);
      const lost = this.runtime.getSnapshot().objectives.find((objective) => objective.id === 'BARRACKS')?.owner === 'BLUE';
      const redeploy = lost && this.advancePrepUntil(() => this.runtime.getAIDebugView().assignments.some((assignment) =>
        assignment.squadId === 'red-infantry-barracks'
        && (assignment.kind === 'RECAPTURE' || assignment.kind === 'FALLBACK')), 80);
      this.preparationOutcome = redeploy
        ? 'BARRACKS_LOST_AND_AI_REDEPLOY_READY'
        : lost ? 'BARRACKS_LOST_BUT_REDEPLOY_NOT_REACHED' : 'BARRACKS_CAPTURE_NOT_REACHED';
      return;
    }
    if (scenario === 'COMMAND_CRITICAL') {
      this.prepareObjectivePressure('COMMAND', 0.52, 1_600);
      const command = this.runtime.getSnapshot().objectives.find((objective) => objective.id === 'COMMAND');
      const crossed = Boolean(command && command.captureProgress >= 0.5);
      const emergency = crossed && this.advancePrepUntil(() => {
        const debug = this.runtime.getAIDebugView();
        const commandThreat = debug.threats.find((threat) => threat.objectiveId === 'COMMAND');
        return debug.commandCritical
          && (commandThreat?.captureProgress ?? 0) >= 0.5
          && debug.assignments.some((assignment) => assignment.kind === 'COMMAND_EMERGENCY');
      }, 40);
      this.preparationOutcome = emergency ? 'COMMAND_EMERGENCY_THRESHOLD_READY' : 'COMMAND_CRITICAL_THRESHOLD_NOT_REACHED';
      return;
    }
    if (scenario === 'REINFORCEMENT') {
      const red = this.runtime.createCommandPort('ai-defense-v0');
      red.issue(this.nextPrepId('reinforcement'), { kind: 'REQUEST_REINFORCEMENT', role: 'infantry' });
      this.advancePrepUntil(() => this.runtime.getRuntimeTrace().some((event) => event.kind === 'REINFORCEMENT_SPAWNED'), 8);
      this.advancePrepTicks(20);
      this.preparationOutcome = this.runtime.getRuntimeTrace().some((event) => event.kind === 'REINFORCEMENT_SPAWNED')
        ? 'REINFORCEMENT_SPAWN_AND_MOVEMENT_READY'
        : 'REINFORCEMENT_NOT_SPAWNED';
      return;
    }
    this.moveAllBlue({ x: 650, y: 255 }, 'pursuit-pressure');
    this.advancePrepUntil(() => this.runtime.getAIDebugView().assignments.some((assignment) => assignment.kind === 'BOUNDED_PURSUIT'), 360);
    const ended = this.advancePrepUntil(() => this.runtime.getRuntimeTrace().some((event) => event.kind === 'PURSUIT_ENDED'), 100);
    this.preparationOutcome = ended ? 'PURSUIT_LIMIT_AND_RETURN_COMMAND_READY' : 'PURSUIT_END_NOT_REACHED';
  }

  /**
   * Evidence setup stays inside the same command boundary. RED debug orders
   * represent controlled QA positioning and are physically simulated; no state
   * object is ever written directly.
   */
  private prepareObjectivePressure(objectiveId: 'BARRACKS' | 'COMMAND', targetProgress: number, maxTicks: number): void {
    const objective = FRONTIER_VILLAGE_MAP.objectives[objectiveId];
    const blue = this.runtime.createCommandPort('local-player');
    const red = this.runtime.createCommandPort('ai-defense-v0');
    const safeRedAnchor = objectiveId === 'COMMAND' ? { x: 700, y: 320 } : { x: 930, y: 625 };
    this.moveAllBlue(objective.position, `${objectiveId.toLowerCase()}-pressure`);

    for (let index = 0; index < maxTicks; index += 1) {
      this.runtime.step();
      const objectiveState = this.runtime.getSnapshot().objectives.find((candidate) => candidate.id === objectiveId);
      if (!objectiveState || objectiveState.owner === 'BLUE' || objectiveState.captureProgress >= targetProgress) return;
      if (index % 18 !== 0) continue;
      for (const squad of this.runtime.getSnapshot().control.squads.filter((candidate) => candidate.faction === 'RED' && candidate.alive)) {
        red.issue(this.nextPrepId(`qa-clear-${objectiveId}`), {
          kind: 'MOVE',
          squadId: squad.squadId,
          target: { ...safeRedAnchor },
        });
      }
      for (const squad of this.runtime.getSnapshot().control.squads.filter((candidate) => candidate.faction === 'BLUE' && candidate.alive)) {
        blue.issue(this.nextPrepId(`qa-pressure-${objectiveId}`), {
          kind: 'MOVE',
          squadId: squad.squadId,
          target: { ...objective.position },
        });
      }
    }
  }

  private moveAllBlue(target: Readonly<{ x: number; y: number }>, prefix: string): void {
    const port = this.runtime.createCommandPort('local-player');
    for (const squad of this.runtime.getSnapshot().control.squads.filter((candidate) => candidate.faction === 'BLUE' && candidate.alive)) {
      port.issue(this.nextPrepId(prefix), { kind: 'MOVE', squadId: squad.squadId, target: { ...target } });
    }
  }

  private nextPrepId(prefix: string): string {
    this.prepSequence += 1;
    return `g3-debug-${prefix}-${this.prepSequence}`;
  }

  private advancePrepUntil(predicate: () => boolean, maxTicks: number): boolean {
    for (let index = 0; index < maxTicks && !predicate(); index += 1) this.runtime.step();
    return predicate();
  }

  private advancePrepTicks(ticks: number): void {
    for (let index = 0; index < ticks; index += 1) this.runtime.step();
  }

  private createPlayerPortAdapter(): ActorBoundCommandPort {
    const port = this.runtime.createCommandPort('local-player');
    return {
      actorId: port.actorId,
      faction: port.faction,
      getCurrentTick: () => port.getCurrentTick(),
      issue: (commandId: string, command: GameplayCommand, issuedTick?: number): CommandResult | null => {
        const result = port.issue(commandId, command, issuedTick);
        return result ? toG1CommandResult(result) : null;
      },
    };
  }

  private dispatchIntent(intent: PlayerIntent): void {
    const immediate = this.controller.handleIntent(intent);
    if (immediate) this.lastResult = toG3CommandResult(immediate);
    if (this.paused) this.advanceTicks(1, false);
    this.render();
  }

  private advanceTicks(ticks = 1, shouldRender = true): void {
    const safeTicks = Math.max(0, Math.min(2_000, Math.trunc(ticks)));
    for (let index = 0; index < safeTicks; index += 1) {
      this.runtime.step();
      const results = this.runtime.drainCommandResults();
      if (results.length > 0) {
        const playerResults = results.filter((result) => result.commandId.startsWith('local-player:')).map(toG1CommandResult);
        this.controller.consumeResults(playerResults);
        this.lastResult = results.at(-1) ?? this.lastResult;
      }
    }
    if (shouldRender) this.render();
  }

  private render(): void {
    if (!this.renderer || !this.runtime || !this.controller) return;
    const definition = SCENARIOS[this.scenario];
    const interaction = this.controller.getInteractionState();
    const scene: G3DebugSceneView = {
      scenario: this.scenario,
      scenarioTitle: definition.title,
      scenarioNote: definition.note,
      paused: this.paused,
      snapshot: this.runtime.getSnapshot(),
      presentationObservation: this.createPresentationObservation(),
      aiObservation: this.runtime.getDefenseAIObservation(),
      aiDebug: this.runtime.getAIDebugView(),
      selectedSquadId: interaction.selectedSquadId,
      commandMode: interaction.mode,
      lastResult: this.lastResult,
    };
    this.renderer.render(scene);
    this.canvas.dataset.scenario = this.scenario;
    this.canvas.dataset.paused = this.paused ? 'true' : 'false';
    this.canvas.dataset.preparationOutcome = this.preparationOutcome;
    this.scenarioButtons.forEach((button) => button.classList.toggle('active', button.dataset.g3Scenario === this.scenario));
    this.modeButtons.forEach((button) => button.classList.toggle('active', button.dataset.g3Mode === interaction.mode));
    this.pauseButton.textContent = this.paused ? 'RUN [SPACE]' : 'PAUSE [SPACE]';
    const decision = scene.aiDebug.lastDecision?.priority ?? 'PENDING';
    this.statusElement.textContent = `${decision} · VIS ${scene.aiObservation.visibleEnemies.length} · ${this.preparationOutcome}`;
  }

  private createPresentationObservation(): ObjectiveObservationView {
    const snapshot = this.runtime.getSnapshot();
    const publicObjectives = this.runtime.getObservation('BLUE').objectives;
    return {
      observerFaction: 'BLUE',
      tick: snapshot.tick,
      halfStatus: snapshot.halfStatus,
      objectives: publicObjectives,
      squads: snapshot.control.squads.map((squad) => ({
        ...squad,
        memberIds: [...squad.memberIds],
        position: { ...squad.position },
        path: squad.path.map((point) => ({ ...point })),
        target: squad.target ? { ...squad.target } : null,
        holdAnchor: squad.holdAnchor ? { ...squad.holdAnchor } : null,
        rally: { ...squad.rally },
        visibility: squad.faction === 'BLUE' ? 'OWN' as const : 'VISIBLE_ENEMY' as const,
      })),
    };
  }

  private getEvidenceState(): Readonly<G3DebugEvidenceState> {
    const debug = this.runtime.getAIDebugView();
    const interaction = this.controller.getInteractionState();
    const snapshot = this.runtime.getSnapshot();
    const trace = this.runtime.getRuntimeTrace();
    return deepFreeze({
      scenario: this.scenario,
      evidenceFilename: SCENARIOS[this.scenario].filename,
      canvasWidth: 1280 as const,
      canvasHeight: 720 as const,
      paused: this.paused,
      preparationOutcome: this.preparationOutcome,
      selectedSquadId: interaction.selectedSquadId,
      commandMode: interaction.mode,
      visibleBlueToAI: this.runtime.getDefenseAIObservation().visibleEnemies.length,
      decisionPriority: debug.lastDecision?.priority ?? 'PENDING',
      commandCritical: debug.commandCritical,
      secondaryLost: snapshot.objectives.some((objective) => objective.kind === 'SECONDARY' && objective.owner === 'BLUE'),
      reinforcementSpawned: trace.some((event) => event.kind === 'REINFORCEMENT_SPAWNED'),
      pursuitEnded: trace.some((event) => event.kind === 'PURSUIT_ENDED'),
      traceEventCount: trace.length,
    });
  }

  private exportEvidence(): void {
    this.canvas.toBlob((blob) => {
      if (blob) this.download(blob, SCENARIOS[this.scenario].filename, 'g3-evidence-download');
    }, 'image/png');
  }

  private exportRuntimeTrace(): void {
    const payload = JSON.stringify({
      exportedAt: new Date().toISOString(),
      scenario: this.scenario,
      evidenceState: this.getEvidenceState(),
      trace: this.runtime.getRuntimeTrace(),
    }, null, 2);
    this.download(new Blob([payload], { type: 'application/json' }), `G3_RUNTIME_TRACE_${this.scenario}.json`, 'g3-trace-download');
  }

  private download(blob: Blob, filename: string, testId: string): void {
    this.persistLocalEvidence(blob, filename);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.hidden = true;
    anchor.dataset.testid = testId;
    this.shell.append(anchor);
    anchor.click();
    window.setTimeout(() => { anchor.remove(); URL.revokeObjectURL(url); }, 0);
  }

  private persistLocalEvidence(blob: Blob, filename: string): void {
    const port = new URLSearchParams(window.location.search).get('evidencePort');
    if (!port || !/^\d{4,5}$/.test(port)
      || (window.location.hostname !== '127.0.0.1' && window.location.hostname !== 'localhost')) return;
    void fetch(`http://127.0.0.1:${port}/evidence/${encodeURIComponent(filename)}`, {
      method: 'POST',
      body: blob,
    }).then((response) => {
      if (!response.ok) throw new Error(`Evidence export failed with HTTP ${response.status}.`);
    }).catch((error: unknown) => {
      console.error('G3 local evidence export failed.', error);
    });
  }

  private createShell(): HTMLElement {
    const shell = document.createElement('main');
    shell.className = 'g3-debug-shell';
    shell.dataset.testid = 'g3-debug-app';
    shell.innerHTML = `
      <section class="g3-debug-stage">
        <canvas data-g3-canvas data-testid="g3-canvas" width="1280" height="720" aria-label="G3 AI Defense V0 live debug presentation"></canvas>
      </section>
      <nav class="g3-debug-toolbar" aria-label="G3 AI defense debug controls">
        <div class="g3-debug-toolbar-group g3-debug-scenarios">
          <button type="button" data-g3-scenario="IDLE">IDLE <small>ALT+1</small></button>
          <button type="button" data-g3-scenario="NORTH_RESPONSE">NORTH <small>ALT+2</small></button>
          <button type="button" data-g3-scenario="SECONDARY_LOST">LOST <small>ALT+3</small></button>
          <button type="button" data-g3-scenario="COMMAND_CRITICAL">COMMAND <small>ALT+4</small></button>
          <button type="button" data-g3-scenario="REINFORCEMENT">REINFORCE <small>ALT+5</small></button>
          <button type="button" data-g3-scenario="BOUNDED_PURSUIT">PURSUIT <small>ALT+6</small></button>
        </div>
        <div class="g3-debug-toolbar-group g3-debug-orders">
          <button type="button" data-g3-mode="SELECT">SELECT <small>1</small></button>
          <button type="button" data-g3-mode="MOVE">MOVE <small>2</small></button>
          <button type="button" data-g3-mode="ATTACK">ATTACK <small>3</small></button>
          <button type="button" data-g3-action="HOLD">HOLD <small>H</small></button>
          <button type="button" data-g3-action="RETREAT">RETREAT <small>R</small></button>
        </div>
        <div class="g3-debug-toolbar-group g3-debug-runtime">
          <output data-g3-status>READY</output>
          <button type="button" data-g3-action="PAUSE">RUN [SPACE]</button>
          <button type="button" data-g3-action="STEP">STEP [. ]</button>
          <button type="button" data-g3-action="EXPORT">PNG [E]</button>
          <button type="button" data-g3-action="TRACE">TRACE [T]</button>
          <button type="button" data-g3-action="RESET">RESET [ESC]</button>
        </div>
      </nav>`;
    return shell;
  }

  private required<T extends Element = HTMLElement>(selector: string): T {
    const element = this.shell.querySelector<T>(selector);
    if (!element) throw new Error(`G3 debug element not found: ${selector}`);
    return element;
  }
}

function toG1CommandResult(result: Readonly<G3CommandResult>): CommandResult {
  return {
    accepted: result.accepted,
    commandId: result.commandId,
    reasonCode: result.reasonCode as CommandReasonCode,
    debugMessage: result.debugMessage,
    appliedTick: result.appliedTick,
    affectedEntityIds: result.affectedEntityIds ? [...result.affectedEntityIds] : undefined,
  };
}

function toG3CommandResult(result: Readonly<CommandResult>): G3CommandResult {
  return { ...result, affectedEntityIds: result.affectedEntityIds ? [...result.affectedEntityIds] : undefined };
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}

