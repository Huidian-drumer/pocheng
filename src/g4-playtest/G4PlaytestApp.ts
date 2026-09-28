import './g4-playtest.css';
import type {
  CommandResult,
  GameplayRole,
  SquadState,
  VillageControlState,
} from '../game/g1/types';
import { FRONTIER_VILLAGE_MAP } from '../game/g2/FrontierVillageMap';
import type { ObjectiveObservationView, RallyId } from '../game/g2/types';
import {
  G3_DEFAULT_NORTH_WEST_CONFIG,
  G3_FORMAL_RALLY_CONFIGS,
  type G3FormalHalfConfig,
} from '../game/g3/G3DefenseConfig';
import { G3_ATTACKER_ROSTER } from '../game/g3/G3DefenseFixture';
import type { G3DebugView } from '../game/g3/types';
import { G4HalfRuntime } from '../game/g4/G4HalfRuntime';
import {
  accumulateG42PointerMovement,
  classifyG42PointerRelease,
  G42InteractionController,
  type G42BattleGroup,
  type G42GroupCommandResult,
  type G42InteractionState,
  type G42SelectionPreset,
} from '../game/g4/G42InteractionController';
import {
  G4PlaythroughDriver,
  type G4EvidenceMilestone,
  type G4PlaythroughSummary,
} from '../game/g4/G4PlaythroughDriver';
import type {
  G4FullTrace,
  G4HalfSnapshot,
  G4PlaythroughRoute,
  G4TimingProfileId,
} from '../game/g4/types';
import {
  G4PlaytestRenderer,
  type G42CanvasHit,
  type G42OrderFeedbackView,
  type G4PlaytestSceneView,
} from './G4PlaytestRenderer';

const FIXED_STEP_SECONDS = 0.05;
const FIXED_STEP_MS = FIXED_STEP_SECONDS * 1_000;
const MAX_FRAME_MS = 250;
const QA_TICKS_PER_FRAME = 10;

const ROUTES: readonly G4PlaythroughRoute[] = Object.freeze([
  'DIRECT_COMMAND_RUSH',
  'BARRACKS_FIRST',
  'WORKSHOP_FIRST',
  'GRANARY_FIRST',
  'FEINT_SWITCH',
]);

const MILESTONES: readonly G4EvidenceMilestone[] = Object.freeze([
  'PREPARATION',
  'FIRST_CONTACT',
  'SECONDARY_FIGHT',
  'AI_RESERVE_RESPONSE',
  'COMMAND_FINAL_FIGHT',
  'HALF_RESULT',
]);

const EVIDENCE_FILENAMES: Readonly<Record<G4EvidenceMilestone, string>> = Object.freeze({
  PREPARATION: '01_PREPARATION.png',
  FIRST_CONTACT: '02_FIRST_CONTACT.png',
  SECONDARY_FIGHT: '03_SECONDARY_FIGHT.png',
  AI_RESERVE_RESPONSE: '04_AI_RESERVE_RESPONSE.png',
  COMMAND_FINAL_FIGHT: '05_COMMAND_FINAL_FIGHT.png',
  HALF_RESULT: '06_HALF_RESULT.png',
});

const G42_EVIDENCE_FILENAMES = Object.freeze([
  '01_PREPARATION_GROUPS.png',
  '02_PRIMARY_SELECTED.png',
  '03_GROUP_MOVE_CONTEXT_CLICK.png',
  '04_GROUP_ATTACK_CONTEXT_CLICK.png',
  '05_SINGLE_SQUAD_OVERRIDE.png',
  '06_GROUP_RETREAT.png',
] as const);

export type G4RallyConfigId =
  | 'NORTH_EAST'
  | 'NORTH_WEST'
  | 'EAST_NORTH'
  | 'EAST_SOUTH'
  | 'SOUTH_EAST'
  | 'SOUTH_WEST'
  | 'WEST_NORTH'
  | 'WEST_SOUTH';

/** Backwards-compatible API name retained for the hidden QA evidence tools. */
export type G4QaConfigId = G4RallyConfigId;

const RALLY_CONFIGS: Readonly<Record<G4RallyConfigId, Readonly<G3FormalHalfConfig>>> = Object.freeze({
  NORTH_EAST: findFormalRallyConfig('NORTH_RALLY', 'EAST_RALLY'),
  NORTH_WEST: findFormalRallyConfig('NORTH_RALLY', 'WEST_RALLY'),
  EAST_NORTH: findFormalRallyConfig('EAST_RALLY', 'NORTH_RALLY'),
  EAST_SOUTH: findFormalRallyConfig('EAST_RALLY', 'SOUTH_RALLY'),
  SOUTH_EAST: findFormalRallyConfig('SOUTH_RALLY', 'EAST_RALLY'),
  SOUTH_WEST: findFormalRallyConfig('SOUTH_RALLY', 'WEST_RALLY'),
  WEST_NORTH: findFormalRallyConfig('WEST_RALLY', 'NORTH_RALLY'),
  WEST_SOUTH: findFormalRallyConfig('WEST_RALLY', 'SOUTH_RALLY'),
});

const RALLY_CONFIG_IDS = Object.freeze(Object.keys(RALLY_CONFIGS) as G4RallyConfigId[]);
const QA_CONFIGS = RALLY_CONFIGS;

export interface G4PlaytestAppOptions {
  /** Build composition injects this value. URL/query state never selects it. */
  timingProfile?: G4TimingProfileId;
  config?: G3FormalHalfConfig;
}

export interface G4PlaytestEvidenceState {
  readonly canvasWidth: 1280;
  readonly canvasHeight: 720;
  readonly timingProfile: G4TimingProfileId;
  readonly releaseRecordEligible: boolean;
  readonly entryMode: 'MANUAL_PLAYTEST';
  readonly qaDriverEnabled: boolean;
  readonly phase: G4HalfSnapshot['phase'];
  readonly primaryRally: RallyId;
  readonly secondaryRally: RallyId;
  readonly selectedSquadId: string | null;
  readonly selectedSquadIds: readonly string[];
  readonly selectionKind: G42InteractionState['selectionKind'];
  readonly activeSelectionPreset: G42SelectionPreset;
  readonly groups: G42InteractionState['groups'];
  readonly lastGroupCommand: Readonly<G42GroupCommandResult> | null;
  readonly debugVisible: boolean;
  readonly qaRoute: G4PlaythroughRoute | null;
  readonly qaMilestone: G4EvidenceMilestone | null;
  readonly qaRunning: boolean;
  readonly qaPaused: boolean;
  readonly lastMessage: string | null;
  readonly g4TraceEventCount: number;
  readonly g3TraceEventCount: number;
  readonly completedQaRoutes: readonly G4PlaythroughRoute[];
}

export interface G4PlaytestApi {
  getSnapshot(): Readonly<G4HalfSnapshot>;
  getObservation(): Readonly<ObjectiveObservationView>;
  getAIDebugView(): Readonly<G3DebugView>;
  getFullTrace(): Readonly<G4FullTrace>;
  getEvidenceState(): Readonly<G4PlaytestEvidenceState>;
  getQaSummaries(): readonly Readonly<G4PlaythroughSummary>[];
  deploySquad(squadId: string, destination: 'PRIMARY' | 'SECONDARY'): boolean;
  moveSquadToGroup(squadId: string, destination: G42BattleGroup): boolean;
  selectPreset(preset: Exclude<G42SelectionPreset, 'NONE'>): readonly string[];
  selectSquad(squadId: string): boolean;
  startEarly(): boolean;
  issueHold(): void;
  issueRetreat(): void;
  restart(): void;
  setDebugVisible(visible: boolean): void;
  resumeLive(): void;
  runQaMilestone(
    route: G4PlaythroughRoute,
    milestone: G4EvidenceMilestone,
    config?: G4QaConfigId,
  ): Promise<boolean>;
  runQaRoute(route: G4PlaythroughRoute, config?: G4QaConfigId): Promise<Readonly<G4PlaythroughSummary>>;
  exportCurrent(filename?: string): Promise<string>;
  exportTrace(filename?: string): Promise<string>;
}

declare global {
  interface Window {
    __G4_PLAYTEST__?: Readonly<G4PlaytestApi>;
  }
}

export function startG4PlaytestApp(
  host: HTMLElement,
  options: G4PlaytestAppOptions = {},
): () => void {
  const app = new G4PlaytestApp(host, {
    timingProfile: options.timingProfile ?? 'PLAYABILITY_TIMING_CANDIDATE_A',
    config: options.config ?? G3_DEFAULT_NORTH_WEST_CONFIG,
  });
  app.start();
  return () => app.dispose();
}

class G4PlaytestApp {
  private readonly shell: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: G4PlaytestRenderer;
  private readonly statusElement: HTMLOutputElement;
  private readonly debugPanel: HTMLElement;
  private readonly debugReadout: HTMLElement;
  private readonly manualConfigSelect: HTMLSelectElement;
  private readonly routeSelect: HTMLSelectElement;
  private readonly configSelect: HTMLSelectElement;
  private readonly milestoneSelect: HTMLSelectElement;
  private readonly preparationControls: HTMLElement;
  private readonly combatControls: HTMLElement;
  private readonly preparationSquadButtons: HTMLButtonElement[];
  private readonly combatSquadButtons: HTMLButtonElement[];
  private readonly presetButtons: HTMLButtonElement[];
  private readonly qaSummaries = new Map<G4PlaythroughRoute, Readonly<G4PlaythroughSummary>>();
  private runtime!: G4HalfRuntime;
  private controller!: G42InteractionController;
  private activeConfig: Readonly<G3FormalHalfConfig>;
  private lastResult: CommandResult | null = null;
  private lastGroupResult: Readonly<G42GroupCommandResult> | null = null;
  private orderFeedback: G42OrderFeedbackView | null = null;
  private lastMessage: string | null = null;
  private debugVisible = false;
  private qaRoute: G4PlaythroughRoute | null = null;
  private qaMilestone: G4EvidenceMilestone | null = null;
  private qaRunning = false;
  private qaPaused = false;
  private qaGeneration = 0;
  private animationFrame: number | null = null;
  private previousFrameTime = 0;
  private accumulatorMs = 0;
  private disposed = false;
  private pointerDown: { id: number; x: number; y: number; maxMovementPx: number } | null = null;

  public constructor(
    private readonly host: HTMLElement,
    private readonly options: Required<G4PlaytestAppOptions>,
  ) {
    this.activeConfig = options.config;
    this.shell = this.createShell();
    this.canvas = this.required<HTMLCanvasElement>('[data-g4-canvas]');
    this.renderer = new G4PlaytestRenderer(this.canvas);
    this.statusElement = this.required<HTMLOutputElement>('[data-g4-status]');
    this.debugPanel = this.required('[data-g4-debug-panel]');
    this.debugReadout = this.required('[data-g4-debug-readout]');
    this.manualConfigSelect = this.required<HTMLSelectElement>('[data-g4-manual-config]');
    this.routeSelect = this.required<HTMLSelectElement>('[data-g4-qa-route]');
    this.configSelect = this.required<HTMLSelectElement>('[data-g4-qa-config]');
    this.milestoneSelect = this.required<HTMLSelectElement>('[data-g4-qa-milestone]');
    this.preparationControls = this.required('[data-g4-preparation-controls]');
    this.combatControls = this.required('[data-g4-combat-controls]');
    this.manualConfigSelect.value = rallyConfigId(this.activeConfig);
    this.preparationSquadButtons = [...this.shell.querySelectorAll<HTMLButtonElement>('[data-g4-prep-squad]')];
    this.combatSquadButtons = [...this.shell.querySelectorAll<HTMLButtonElement>('[data-g4-combat-squad]')];
    this.presetButtons = [...this.shell.querySelectorAll<HTMLButtonElement>('[data-g4-select-preset]')];
    this.resetRuntime();
  }

  public start(): void {
    document.title = 'Strategy Defense · G4.2 Interaction Playtest';
    this.host.replaceChildren(this.shell);
    this.connectInputs();
    this.previousFrameTime = performance.now();
    this.animationFrame = window.requestAnimationFrame(this.frame);
    window.__G4_PLAYTEST__ = Object.freeze({
      getSnapshot: () => this.runtime.getSnapshot(),
      getObservation: () => this.runtime.getPlayerObservation(),
      getAIDebugView: () => this.runtime.getAIDebugView(),
      getFullTrace: () => this.runtime.getFullTrace(),
      getEvidenceState: () => this.getEvidenceState(),
      getQaSummaries: () => Object.freeze([...this.qaSummaries.values()]),
      deploySquad: (squadId, destination) => this.deploySquad(squadId, destination),
      moveSquadToGroup: (squadId, destination) => this.moveSquadToGroup(squadId, destination),
      selectPreset: (preset) => this.selectPreset(preset),
      selectSquad: (squadId) => this.selectSquad(squadId),
      startEarly: () => this.startEarly(),
      issueHold: () => this.issueHold(),
      issueRetreat: () => this.issueRetreat(),
      restart: () => this.restart(),
      setDebugVisible: (visible) => this.setDebugVisible(visible),
      resumeLive: () => this.resumeLive(),
      runQaMilestone: (route, milestone, config) => this.runQaMilestone(route, milestone, config),
      runQaRoute: (route, config) => this.runQaRoute(route, config),
      exportCurrent: (filename) => this.exportCurrent(filename),
      exportTrace: (filename) => this.exportTrace(filename),
    } satisfies G4PlaytestApi);
    this.render();
  }

  public dispose(): void {
    this.disposed = true;
    this.qaGeneration += 1;
    if (this.animationFrame !== null) window.cancelAnimationFrame(this.animationFrame);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.shell.removeEventListener('click', this.onButtonClick);
    this.shell.removeEventListener('change', this.onSelectionChange);
    window.removeEventListener('keydown', this.onKeyDown);
    if (window.__G4_PLAYTEST__) delete window.__G4_PLAYTEST__;
  }

  private connectInputs(): void {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.shell.addEventListener('click', this.onButtonClick);
    this.shell.addEventListener('change', this.onSelectionChange);
    window.addEventListener('keydown', this.onKeyDown);
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if ((event.pointerType === 'mouse' && event.button !== 0)
      || this.qaRunning || this.runtime.getPhase() !== 'COMBAT'
      || !this.renderer.containsClientPoint(event.clientX, event.clientY)) return;
    event.preventDefault();
    this.pointerDown = { id: event.pointerId, x: event.clientX, y: event.clientY, maxMovementPx: 0 };
    this.canvas.setPointerCapture(event.pointerId);
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.pointerDown || this.pointerDown.id !== event.pointerId) return;
    event.preventDefault();
    this.pointerDown.maxMovementPx = accumulateG42PointerMovement(
      this.pointerDown.maxMovementPx,
      { x: this.pointerDown.x, y: this.pointerDown.y },
      { x: event.clientX, y: event.clientY },
    );
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.pointerDown || this.pointerDown.id !== event.pointerId) return;
    event.preventDefault();
    const movement = accumulateG42PointerMovement(
      this.pointerDown.maxMovementPx,
      { x: this.pointerDown.x, y: this.pointerDown.y },
      { x: event.clientX, y: event.clientY },
    );
    this.pointerDown = null;
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    if (classifyG42PointerRelease(movement, false) !== 'WORLD_TAP'
      || !this.renderer.containsClientPoint(event.clientX, event.clientY)) return;
    const hit = this.renderer.resolveContextualTarget(
      this.createSceneView(),
      event.clientX,
      event.clientY,
    );
    this.handleCanvasHit(hit);
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (this.pointerDown?.id !== event.pointerId) return;
    this.pointerDown = null;
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
  };

  private readonly onButtonClick = (event: MouseEvent): void => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button');
    if (!button || !this.shell.contains(button)) return;

    const preparationSquadId = button.dataset.g4PrepSquad;
    if (preparationSquadId) {
      const current = this.controller.getGroupForSquad(preparationSquadId);
      if (current) this.moveSquadToGroup(preparationSquadId, current === 'PRIMARY' ? 'SECONDARY' : 'PRIMARY');
      return;
    }
    const combatSquadId = button.dataset.g4CombatSquad;
    if (combatSquadId) {
      this.selectSquad(combatSquadId);
      return;
    }
    const preset = button.dataset.g4SelectPreset as Exclude<G42SelectionPreset, 'NONE'> | undefined;
    if (preset) {
      this.selectPreset(preset);
      return;
    }

    const action = button.dataset.g4Action;
    if (action === 'START_ATTACK') this.startEarly();
    if (action === 'HOLD') this.issueHold();
    if (action === 'RETREAT') this.issueRetreat();
    if (action === 'RESTART') this.restart();
    if (action === 'DEBUG') this.setDebugVisible(!this.debugVisible);

    const evidenceFilename = button.dataset.g4EvidenceFilename;
    if (evidenceFilename) {
      void this.exportCurrent(evidenceFilename).catch((error: unknown) => this.reportQaError(error));
    }

    const qaAction = button.dataset.g4QaAction;
    if (qaAction === 'RUN_MILESTONE') {
      void this.runQaMilestone(
        this.selectedRoute(),
        this.selectedMilestone(),
        this.selectedQaConfig(),
      ).catch((error: unknown) => this.reportQaError(error));
    }
    if (qaAction === 'RUN_ROUTE') {
      void this.runQaRoute(this.selectedRoute(), this.selectedQaConfig())
        .catch((error: unknown) => this.reportQaError(error));
    }
    if (qaAction === 'RESUME_LIVE') this.resumeLive();
    if (qaAction === 'EXPORT') void this.exportCurrent().catch((error: unknown) => this.reportQaError(error));
    if (qaAction === 'TRACE') void this.exportTrace().catch((error: unknown) => this.reportQaError(error));
  };

  private readonly onSelectionChange = (event: Event): void => {
    const select = event.target as HTMLSelectElement | null;
    if (!select || !this.shell.contains(select)) return;
    if (select === this.manualConfigSelect) {
      this.changeManualConfig(select.value as G4RallyConfigId);
      return;
    }
    if (select === this.routeSelect) {
      this.configSelect.value = defaultQaConfig(select.value as G4PlaythroughRoute);
    }
    this.render();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) return;
    if (event.key.toLowerCase() === 'h') this.issueHold();
    if (event.key.toLowerCase() === 'r' && !event.ctrlKey && !event.metaKey) {
      this.issueRetreat();
    }
    if (event.key === 'Enter' && this.runtime.getPhase() === 'PREPARATION') this.startEarly();
    if (event.key.toLowerCase() === 'd') this.setDebugVisible(!this.debugVisible);
    if (event.key === 'Escape') this.restart();
  };

  private readonly frame = (now: number): void => {
    if (this.disposed) return;
    const deltaMs = Math.min(MAX_FRAME_MS, Math.max(0, now - this.previousFrameTime));
    this.previousFrameTime = now;
    if (!this.qaRunning && !this.qaPaused) {
      this.accumulatorMs += deltaMs;
      while (this.accumulatorMs >= FIXED_STEP_MS) {
        this.advanceTicks(1, false);
        this.accumulatorMs -= FIXED_STEP_MS;
      }
    }
    this.render();
    this.animationFrame = window.requestAnimationFrame(this.frame);
  };

  private resetRuntime(): void {
    this.qaGeneration += 1;
    this.runtime = new G4HalfRuntime({
      config: this.activeConfig,
      timingProfile: this.options.timingProfile,
    });
    this.controller = this.createController();
    this.syncPreparationGroupsToRuntime();
    this.lastResult = null;
    this.lastGroupResult = null;
    this.orderFeedback = null;
    this.lastMessage = 'Default 3+3 Battle Groups ready. Tap a squad card only if you want to switch its group.';
    this.qaRoute = null;
    this.qaMilestone = null;
    this.qaRunning = false;
    this.qaPaused = false;
    this.accumulatorMs = 0;
    this.previousFrameTime = performance.now();
  }

  private restart(): void {
    this.resetRuntime();
    this.render();
  }

  private changeManualConfig(configId: G4RallyConfigId): void {
    const config = RALLY_CONFIGS[configId];
    if (!config) {
      this.manualConfigSelect.value = rallyConfigId(this.activeConfig);
      this.lastMessage = `Rally configuration rejected · ${configId}.`;
      this.render();
      return;
    }
    if (this.qaRunning || this.runtime.getPhase() === 'COMBAT') {
      this.manualConfigSelect.value = rallyConfigId(this.activeConfig);
      this.lastMessage = 'Restart the current battle before changing Rally Config.';
      this.render();
      return;
    }
    this.activeConfig = config;
    this.resetRuntime();
    this.manualConfigSelect.value = configId;
    this.lastMessage = `Manual Rally Config ready · ${rallyConfigLabel(configId)}.`;
    this.render();
  }

  private createController(): G42InteractionController {
    return new G42InteractionController({
      commandPort: this.runtime.createPlayerCommandPort(),
      getControlSnapshot: () => this.createObservedControlView(),
      getObservation: () => this.runtime.getPlayerObservation(),
      navigationMap: FRONTIER_VILLAGE_MAP.groundNavigation,
      roster: G3_ATTACKER_ROSTER.map((entry) => ({
        squadId: entry.squadId,
        role: entry.role,
        defaultGroup: entry.deployment,
      })),
    });
  }

  private createObservedControlView(): Readonly<VillageControlState> {
    const observation = this.runtime.getPlayerObservation();
    const runtimeControl = this.runtime.getSnapshot().runtime.control;
    const squads: SquadState[] = observation.squads.map((squad) => ({
      squadId: squad.squadId,
      memberIds: [...squad.memberIds],
      faction: squad.faction,
      role: squad.role,
      alive: squad.alive,
      hp: squad.hp,
      maxHp: squad.maxHp,
      position: { ...squad.position },
      order: squad.order,
      path: squad.path.map((point) => ({ ...point })),
      target: squad.target ? { ...squad.target } : null,
      holdAnchor: squad.holdAnchor ? { ...squad.holdAnchor } : null,
      rally: { ...squad.rally },
      cooldown: squad.cooldown,
    }));
    return {
      tick: observation.tick,
      fixedStepSeconds: runtimeControl.fixedStepSeconds,
      commandPoints: {
        BLUE: { ...runtimeControl.commandPoints.BLUE },
        // The controller requires both keys, but RED resources are not part of the player view.
        RED: { initial: 0, current: 0, max: 0 },
      },
      squads,
    };
  }

  private deploySquad(squadId: string, destination: 'PRIMARY' | 'SECONDARY'): boolean {
    const snapshot = this.runtime.getSnapshot();
    const rallyId = destination === 'PRIMARY' ? snapshot.metrics.primaryRally : snapshot.metrics.secondaryRally;
    const result = this.runtime.deploySquad(squadId, rallyId);
    this.lastMessage = result.accepted
      ? `${humanizeSquadId(squadId)} assigned to ${destination} · ${rallyId}.`
      : `Deployment rejected · ${result.reasonCode}.`;
    this.render();
    return result.accepted;
  }

  private syncPreparationGroupsToRuntime(): void {
    for (const entry of G3_ATTACKER_ROSTER) {
      const group = this.controller.getGroupForSquad(entry.squadId) ?? entry.deployment;
      const rallyId = group === 'PRIMARY' ? this.activeConfig.primaryRally : this.activeConfig.secondaryRally;
      this.runtime.deploySquad(entry.squadId, rallyId);
    }
  }

  private moveSquadToGroup(squadId: string, destination: G42BattleGroup): boolean {
    if (this.qaRunning || this.runtime.getPhase() !== 'PREPARATION') return false;
    const previous = this.controller.getGroupForSquad(squadId);
    const moved = this.controller.moveSquadToGroup(squadId, destination);
    if (!moved) {
      this.lastMessage = previous === destination
        ? `${humanizeSquadId(squadId)} is already in ${destination}.`
        : 'Each active Battle Group must keep at least one squad.';
      this.render();
      return previous === destination;
    }
    const accepted = this.deploySquad(squadId, destination);
    if (!accepted && previous) this.controller.moveSquadToGroup(squadId, previous);
    this.lastMessage = accepted
      ? `${humanizeSquadId(squadId)} moved to ${destination} GROUP.`
      : this.lastMessage;
    this.render();
    return accepted;
  }

  private selectPreset(preset: Exclude<G42SelectionPreset, 'NONE'>): readonly string[] {
    if (this.qaRunning || this.runtime.getPhase() !== 'COMBAT') return Object.freeze([]);
    const selected = this.controller.selectPreset(preset);
    this.lastMessage = selected.length > 0
      ? `${preset} selected · ${selected.length} living squad${selected.length === 1 ? '' : 's'}.`
      : `${preset} has no living squads.`;
    this.render();
    return selected;
  }

  private selectSquad(squadId: string): boolean {
    if (this.qaRunning || this.runtime.getPhase() !== 'COMBAT') return false;
    const selected = this.controller.selectSquad(squadId);
    this.lastMessage = selected
      ? `${humanizeSquadId(squadId)} selected for squad override.`
      : `${humanizeSquadId(squadId)} is not available.`;
    this.render();
    return selected;
  }

  private startEarly(): boolean {
    const accepted = this.runtime.startEarly();
    this.lastMessage = accepted
      ? `Combat started · full ${this.runtime.getSnapshot().timing.combatSeconds}s combat timer preserved.`
      : 'Early Start is only available during preparation.';
    this.render();
    return accepted;
  }

  private handleCanvasHit(hit: Readonly<G42CanvasHit>): void {
    if (hit.kind === 'OWN_SQUAD') {
      this.selectSquad(hit.squadId);
      return;
    }
    const result = this.controller.issueContextualOrder(hit);
    if (!result) {
      this.lastMessage = 'Select ALL, PRIMARY, SECONDARY, or one squad before issuing an order.';
      this.render();
      return;
    }
    this.consumeGroupResult(result, hit);
  }

  private issueHold(): void {
    if (this.qaRunning || this.runtime.getPhase() !== 'COMBAT') return;
    const result = this.controller.issueHold();
    if (!result) {
      this.lastMessage = 'Select a Battle Group or squad before HOLD.';
      this.render();
      return;
    }
    this.consumeGroupResult(result);
  }

  private issueRetreat(): void {
    if (this.qaRunning || this.runtime.getPhase() !== 'COMBAT') return;
    const result = this.controller.issueRetreat();
    if (!result) {
      this.lastMessage = 'Select a Battle Group or squad before RETREAT.';
      this.render();
      return;
    }
    this.consumeGroupResult(result);
  }

  private consumeGroupResult(
    result: Readonly<G42GroupCommandResult>,
    target?: Exclude<G42CanvasHit, { kind: 'OWN_SQUAD' }>,
  ): void {
    this.lastGroupResult = result;
    const admitted = result.acceptedCount + result.pendingCount;
    this.lastMessage = result.rejectedCount === 0
      ? `${result.orderKind} received · ${admitted} squad${admitted === 1 ? '' : 's'}.`
      : `${result.orderKind} · ${admitted} admitted / ${result.rejectedCount} rejected.`;
    if (admitted > 0) this.orderFeedback = this.createOrderFeedback(result, target);
    if (this.qaPaused && this.runtime.getPhase() === 'COMBAT') this.advanceTicks(1, false);
    this.render();
  }

  private consumeImmediateResult(result: Readonly<CommandResult>): void {
    this.lastResult = { ...result, affectedEntityIds: result.affectedEntityIds ? [...result.affectedEntityIds] : undefined };
    this.lastMessage = result.accepted
      ? `Command accepted · ${result.reasonCode}.`
      : `Command rejected · ${result.reasonCode}.`;
  }

  private advanceTicks(ticks = 1, shouldRender = true): void {
    const safeTicks = Math.max(0, Math.min(2_000, Math.trunc(ticks)));
    for (let index = 0; index < safeTicks && this.runtime.getPhase() !== 'RESULT'; index += 1) {
      this.runtime.step(FIXED_STEP_SECONDS);
      const results = this.runtime.drainCommandResults();
      if (results.length > 0) {
        const resolvedGroups = this.controller.consumeResults(results);
        if (resolvedGroups.length > 0) {
          const resolved = resolvedGroups.at(-1)!;
          this.lastGroupResult = resolved;
          this.lastMessage = resolved.pendingCount > 0
            ? `${resolved.orderKind} resolving · ${resolved.pendingCount} pending.`
            : `${resolved.orderKind} confirmed · ${resolved.acceptedCount} accepted / ${resolved.rejectedCount} rejected.`;
          if (this.orderFeedback?.operationId === resolved.operationId) {
            this.orderFeedback = this.createOrderFeedback(resolved);
          }
        } else {
          this.consumeImmediateResult(results.at(-1)!);
        }
      }
      this.controller.updateObjectiveOrders();
    }
    if (shouldRender) this.render();
  }

  private createOrderFeedback(
    result: Readonly<G42GroupCommandResult>,
    target?: Exclude<G42CanvasHit, { kind: 'OWN_SQUAD' }>,
  ): G42OrderFeedbackView {
    const squads = this.createObservedControlView().squads;
    const previous = this.orderFeedback?.operationId === result.operationId ? this.orderFeedback : null;
    const members = result.perSquadResults
      .filter((entry) => entry.status !== 'REJECTED')
      .map((entry) => {
        const squad = squads.find((candidate) => candidate.squadId === entry.squadId);
        const explicitTarget = typeof entry.target === 'object' ? entry.target : undefined;
        const destination = explicitTarget
          ?? (result.orderKind === 'RETREAT' ? squad?.rally : undefined)
          ?? (result.orderKind === 'HOLD' ? squad?.position : undefined);
        return {
          squadId: entry.squadId,
          from: squad ? { ...squad.position } : null,
          destination: destination ? { ...destination } : null,
        };
      });
    return Object.freeze({
      operationId: result.operationId,
      kind: result.orderKind,
      startedAtMs: performance.now(),
      durationMs: 2_000,
      members: Object.freeze(members.map((entry) => Object.freeze(entry))),
      enemyTargetSquadId: target?.kind === 'ENEMY_SQUAD' ? target.squadId : previous?.enemyTargetSquadId ?? null,
      objectiveId: target?.kind === 'OBJECTIVE' ? target.objectiveId : previous?.objectiveId ?? null,
      groundTarget: target?.kind === 'GROUND' ? { ...target.position } : previous?.groundTarget ?? null,
    });
  }

  private createSceneView(): G4PlaytestSceneView {
    if (this.orderFeedback
      && performance.now() - this.orderFeedback.startedAtMs > this.orderFeedback.durationMs) {
      this.orderFeedback = null;
    }
    const interaction = this.controller.getInteractionState();
    return {
      snapshot: this.runtime.getSnapshot(),
      observation: this.runtime.getPlayerObservation(),
      selectedSquadIds: interaction.selectedSquadIds,
      selectionKind: interaction.selectionKind,
      activeSelectionPreset: interaction.activeSelectionPreset,
      groups: interaction.groups,
      orderFeedback: this.orderFeedback,
      nowMs: performance.now(),
      debugVisible: this.debugVisible,
      lastMessage: this.lastMessage,
      qaRoute: this.qaRoute,
      qaMilestone: this.qaMilestone,
      qaRunning: this.qaRunning,
    };
  }

  private render(): void {
    if (!this.runtime || !this.controller) return;
    const snapshot = this.runtime.getSnapshot();
    const interaction = this.controller.getInteractionState();
    const scene = this.createSceneView();
    this.renderer.render(scene);
    this.canvas.dataset.phase = snapshot.phase;
    this.canvas.dataset.timingProfile = snapshot.timing.id;
    this.canvas.dataset.qaRoute = this.qaRoute ?? '';
    this.canvas.dataset.qaMilestone = this.qaMilestone ?? '';
    this.canvas.dataset.qaRunning = this.qaRunning ? 'true' : 'false';
    this.canvas.dataset.entryMode = 'MANUAL_PLAYTEST';
    this.canvas.dataset.qaDriverEnabled = this.qaRunning ? 'true' : 'false';
    this.canvas.dataset.selectionKind = interaction.selectionKind;
    this.canvas.dataset.selectionPreset = interaction.activeSelectionPreset;
    this.canvas.dataset.selectedSquadCount = `${interaction.selectedSquadIds.length}`;
    this.canvas.dataset.orderFeedback = this.orderFeedback?.kind ?? '';

    this.preparationControls.hidden = snapshot.phase !== 'PREPARATION';
    this.combatControls.hidden = snapshot.phase === 'PREPARATION';
    this.preparationSquadButtons.forEach((button) => {
      const squadId = button.dataset.g4PrepSquad ?? '';
      const group = this.controller.getGroupForSquad(squadId) ?? 'PRIMARY';
      const destination = group === 'PRIMARY' ? 'SECONDARY' : 'PRIMARY';
      const groupContainer = this.required(`[data-g4-prep-group-squads="${group}"]`);
      if (button.parentElement !== groupContainer) groupContainer.append(button);
      button.disabled = snapshot.phase !== 'PREPARATION' || this.qaRunning;
      button.dataset.group = group;
      button.setAttribute('aria-label', `Move ${humanizeSquadId(squadId)} to ${destination} Group`);
      const badge = button.querySelector('[data-g4-group-badge]');
      if (badge) badge.textContent = group === 'PRIMARY' ? 'P' : 'S';
    });
    this.combatSquadButtons.forEach((button) => {
      const squadId = button.dataset.g4CombatSquad ?? '';
      const squad = scene.observation.squads.find((candidate) => candidate.squadId === squadId && candidate.faction === 'BLUE');
      const selected = interaction.selectedSquadIds.includes(squadId);
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
      button.disabled = snapshot.phase !== 'COMBAT' || this.qaRunning || !squad?.alive;
      button.dataset.group = this.controller.getGroupForSquad(squadId) ?? '';
      button.dataset.alive = squad?.alive ? 'true' : 'false';
    });
    this.presetButtons.forEach((button) => {
      const preset = button.dataset.g4SelectPreset as G42SelectionPreset | undefined;
      const selected = preset === interaction.activeSelectionPreset;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
      button.disabled = snapshot.phase !== 'COMBAT' || this.qaRunning;
    });
    for (const button of this.shell.querySelectorAll<HTMLButtonElement>('[data-g4-action="HOLD"], [data-g4-action="RETREAT"]')) {
      button.disabled = snapshot.phase !== 'COMBAT' || this.qaRunning || interaction.selectedSquadIds.length === 0;
    }
    const startAttack = this.required<HTMLButtonElement>('[data-g4-action="START_ATTACK"]');
    startAttack.disabled = snapshot.phase !== 'PREPARATION' || this.qaRunning;
    this.manualConfigSelect.disabled = snapshot.phase !== 'PREPARATION' || this.qaRunning;
    const debugToggle = this.required<HTMLButtonElement>('[data-g4-action="DEBUG"]');
    debugToggle.classList.toggle('active', this.debugVisible);
    debugToggle.setAttribute('aria-pressed', this.debugVisible ? 'true' : 'false');
    this.debugPanel.hidden = !this.debugVisible;
    this.statusElement.textContent = this.statusText(snapshot);
    this.statusElement.dataset.phase = snapshot.phase;
    if (this.debugVisible) this.renderDebugReadout(snapshot);
  }

  private statusText(snapshot: Readonly<G4HalfSnapshot>): string {
    const profile = timingProfileLabel(snapshot.timing.id);
    if (snapshot.phase === 'PREPARATION') {
      const groups = this.controller.getInteractionState().groups;
      return `${profile} · PREP ${formatSeconds(snapshot.remainingPreparationTime)} · GROUPS ${groups.PRIMARY.length}+${groups.SECONDARY.length}`;
    }
    if (snapshot.phase === 'COMBAT') {
      return `${profile} · COMBAT ${formatSeconds(snapshot.remainingCombatTime)} · SCORE ${snapshot.currentAttackerScorePreview}`;
    }
    const result = snapshot.result;
    return result
      ? `${profile} · ${result.reason} · BLUE ${result.attackerScore} : ${result.defenderScore} RED`
      : `${profile} · RESULT`;
  }

  private renderDebugReadout(snapshot: Readonly<G4HalfSnapshot>): void {
    const ai = this.runtime.getAIDebugView();
    const trace = this.runtime.getFullTrace();
    const payload = {
      timing: snapshot.timing,
      phase: snapshot.phase,
      qa: {
        route: this.qaRoute,
        milestone: this.qaMilestone,
        running: this.qaRunning,
        paused: this.qaPaused,
      },
      selectedResult: this.lastResult,
      ai: {
        decision: ai.lastDecision,
        resources: ai.resources,
        commandCritical: ai.commandCritical,
        threats: ai.threats,
        assignments: ai.assignments,
      },
      metrics: snapshot.metrics,
      result: snapshot.result,
      trace: {
        g4Events: trace.g4Events.slice(-12),
        g3Events: trace.g3Events.slice(-12),
      },
      completedQaRoutes: [...this.qaSummaries.values()],
    };
    this.debugReadout.textContent = JSON.stringify(payload, null, 2);
  }

  private setDebugVisible(visible: boolean): void {
    this.debugVisible = visible;
    this.render();
  }

  private resumeLive(): void {
    if (this.qaRunning) return;
    this.qaPaused = false;
    this.previousFrameTime = performance.now();
    this.accumulatorMs = 0;
    this.lastMessage = 'Live fixed-step play resumed from the captured QA milestone.';
    this.render();
  }

  private async runQaMilestone(
    route: G4PlaythroughRoute,
    milestone: G4EvidenceMilestone,
    configId = defaultQaConfig(route),
  ): Promise<boolean> {
    const result = await this.runQa(route, milestone, configId);
    return result.reached;
  }

  private async runQaRoute(
    route: G4PlaythroughRoute,
    configId = defaultQaConfig(route),
  ): Promise<Readonly<G4PlaythroughSummary>> {
    const result = await this.runQa(route, 'HALF_RESULT', configId);
    if (!result.summary) throw new Error(`${route} did not produce a Half Result.`);
    return result.summary;
  }

  private async runQa(
    route: G4PlaythroughRoute,
    milestone: G4EvidenceMilestone,
    configId: G4QaConfigId,
  ): Promise<{ reached: boolean; summary: Readonly<G4PlaythroughSummary> | null }> {
    if (!ROUTES.includes(route)) throw new RangeError(`Unknown G4 QA route: ${route}`);
    if (!MILESTONES.includes(milestone)) throw new RangeError(`Unknown G4 evidence milestone: ${milestone}`);
    const config = QA_CONFIGS[configId];
    if (!config) throw new RangeError(`Unknown G4 QA configuration: ${configId}`);

    const generation = ++this.qaGeneration;
    this.qaRunning = true;
    this.qaPaused = true;
    this.qaRoute = route;
    this.qaMilestone = milestone;
    this.routeSelect.value = route;
    this.configSelect.value = configId;
    this.milestoneSelect.value = milestone;
    this.lastResult = null;
    this.lastMessage = `QA running · ${route} · ${milestone}.`;

    const driver = new G4PlaythroughDriver({
      route,
      config,
      timingProfile: this.options.timingProfile,
    });
    this.runtime = driver.getRuntime();
    this.controller = this.createController();
    this.render();

    if (milestone !== 'PREPARATION') driver.startCombat();
    while (generation === this.qaGeneration && !this.disposed && !driver.hasReached(milestone)) {
      if (driver.getRuntime().getPhase() === 'RESULT') break;
      driver.step(QA_TICKS_PER_FRAME);
      this.runtime = driver.getRuntime();
      this.render();
      await nextAnimationFrame();
    }

    if (generation !== this.qaGeneration || this.disposed) return { reached: false, summary: null };
    this.runtime = driver.getRuntime();
    this.controller = this.createController();
    const reached = driver.hasReached(milestone);
    const summary = this.runtime.getPhase() === 'RESULT' ? driver.summary() : null;
    if (summary) this.qaSummaries.set(route, summary);
    this.qaRunning = false;
    this.qaPaused = true;
    this.accumulatorMs = 0;
    this.lastMessage = reached
      ? `QA milestone ready · ${route} · ${milestone}.`
      : `QA route ended before ${milestone}.`;
    this.render();
    return { reached, summary };
  }

  private reportQaError(error: unknown): void {
    this.qaRunning = false;
    this.qaPaused = true;
    this.lastMessage = `QA ERROR · ${error instanceof Error ? error.message : String(error)}`;
    console.error('G4 QA action failed.', error);
    this.render();
  }

  private selectedRoute(): G4PlaythroughRoute {
    const route = this.routeSelect.value as G4PlaythroughRoute;
    if (!ROUTES.includes(route)) throw new RangeError(`Unknown G4 route selection: ${route}`);
    return route;
  }

  private selectedMilestone(): G4EvidenceMilestone {
    const milestone = this.milestoneSelect.value as G4EvidenceMilestone;
    if (!MILESTONES.includes(milestone)) throw new RangeError(`Unknown G4 milestone selection: ${milestone}`);
    return milestone;
  }

  private selectedQaConfig(): G4QaConfigId {
    const config = this.configSelect.value as G4QaConfigId;
    if (!QA_CONFIGS[config]) throw new RangeError(`Unknown G4 QA config selection: ${config}`);
    return config;
  }

  private getEvidenceState(): Readonly<G4PlaytestEvidenceState> {
    const snapshot = this.runtime.getSnapshot();
    const interaction = this.controller.getInteractionState();
    const trace = this.runtime.getFullTrace();
    return deepFreeze({
      canvasWidth: 1280 as const,
      canvasHeight: 720 as const,
      timingProfile: snapshot.timing.id,
      releaseRecordEligible: snapshot.timing.releaseRecordEligible,
      entryMode: 'MANUAL_PLAYTEST' as const,
      qaDriverEnabled: this.qaRunning,
      phase: snapshot.phase,
      primaryRally: snapshot.metrics.primaryRally,
      secondaryRally: snapshot.metrics.secondaryRally,
      selectedSquadId: interaction.selectionKind === 'SQUAD' ? interaction.selectedSquadIds[0] ?? null : null,
      selectedSquadIds: [...interaction.selectedSquadIds],
      selectionKind: interaction.selectionKind,
      activeSelectionPreset: interaction.activeSelectionPreset,
      groups: interaction.groups,
      lastGroupCommand: this.lastGroupResult,
      debugVisible: this.debugVisible,
      qaRoute: this.qaRoute,
      qaMilestone: this.qaMilestone,
      qaRunning: this.qaRunning,
      qaPaused: this.qaPaused,
      lastMessage: this.lastMessage,
      g4TraceEventCount: trace.g4Events.length,
      g3TraceEventCount: trace.g3Events.length,
      completedQaRoutes: [...this.qaSummaries.keys()],
    });
  }

  private async exportCurrent(filename?: string): Promise<string> {
    const resolved = safeFilename(filename ?? (
      this.qaMilestone ? EVIDENCE_FILENAMES[this.qaMilestone] : 'G4_FIRST_PLAYABLE.png'
    ));
    const blob = await canvasBlob(this.canvas);
    await this.download(blob, resolved, 'g4-evidence-download');
    this.lastMessage = `PNG exported · ${resolved}.`;
    this.render();
    return resolved;
  }

  private async exportTrace(filename?: string): Promise<string> {
    const route = this.qaRoute ?? 'MANUAL';
    const resolved = safeFilename(filename ?? `G4_PLAYTHROUGH_TRACE_${route}.json`);
    const payload = JSON.stringify({
      exportedAt: new Date().toISOString(),
      evidenceState: this.getEvidenceState(),
      qaSummaries: [...this.qaSummaries.values()],
      trace: this.runtime.getFullTrace(),
    }, null, 2);
    await this.download(new Blob([payload], { type: 'application/json' }), resolved, 'g4-trace-download');
    this.lastMessage = `Trace exported · ${resolved}.`;
    this.render();
    return resolved;
  }

  private async download(blob: Blob, filename: string, testId: string): Promise<void> {
    await this.persistLocalEvidence(blob, filename);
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

  private async persistLocalEvidence(blob: Blob, filename: string): Promise<void> {
    const port = new URLSearchParams(window.location.search).get('evidencePort');
    if (!port || !/^\d{4,5}$/.test(port)
      || (window.location.hostname !== '127.0.0.1' && window.location.hostname !== 'localhost')) return;
    const response = await fetch(`http://127.0.0.1:${port}/evidence/${encodeURIComponent(filename)}`, {
      method: 'POST',
      body: blob,
    });
    if (!response.ok) throw new Error(`Evidence export failed with HTTP ${response.status}.`);
  }

  private createShell(): HTMLElement {
    const preparationCard = (entry: (typeof G3_ATTACKER_ROSTER)[number], index: number): string => `
      <button type="button" data-g4-prep-squad="${entry.squadId}" data-testid="g42-prep-${entry.squadId}" aria-label="Move ${entry.role} squad ${index + 1} to the other group">
        <strong>${roleLabel(entry.role)}</strong>
        <small>${shortSquadLabel(entry.squadId)}</small>
        <span data-g4-group-badge aria-label="Battle Group">${entry.deployment === 'PRIMARY' ? 'P' : 'S'}</span>
      </button>`;
    const combatCards = G3_ATTACKER_ROSTER.map((entry) => `
      <button type="button" data-g4-combat-squad="${entry.squadId}" data-testid="g42-squad-${entry.squadId}" aria-label="Select ${entry.role} ${shortSquadLabel(entry.squadId)}" aria-pressed="false">
        <strong>${roleLabel(entry.role)}</strong><small>${shortSquadLabel(entry.squadId)}</small>
      </button>`).join('');
    const primaryCards = G3_ATTACKER_ROSTER.map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => entry.deployment === 'PRIMARY')
      .map(({ entry, index }) => preparationCard(entry, index)).join('');
    const secondaryCards = G3_ATTACKER_ROSTER.map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => entry.deployment === 'SECONDARY')
      .map(({ entry, index }) => preparationCard(entry, index)).join('');
    const evidenceButtons = G42_EVIDENCE_FILENAMES.map((filename, index) => `
      <button type="button" data-g4-evidence-filename="${filename}" data-testid="g42-export-${index + 1}">${index + 1} · ${filename.replace('.png', '')}</button>`).join('');
    const shell = document.createElement('main');
    shell.className = 'g4-playtest-shell';
    shell.dataset.testid = 'g4-playtest-app';
    shell.dataset.entryMode = 'MANUAL_PLAYTEST';
    shell.innerHTML = `
      <section class="g4-playtest-stage">
        <canvas class="g4-playtest-canvas" data-g4-canvas data-testid="g4-canvas" width="1280" height="720" aria-label="Strategy Defense G4 first playable battlefield"></canvas>
      </section>
      <nav class="g4-playtest-toolbar" aria-label="G4 first playable controls">
        <div class="g4-playtest-toolbar-group g4-manual-setup" aria-label="Manual playtest setup">
          <span class="g4-manual-badge">MANUAL PLAYTEST</span>
          <label>RALLY CONFIG
            <select data-g4-manual-config aria-label="Rally Config">
              ${RALLY_CONFIG_IDS.map((configId) => `<option value="${configId}">${rallyConfigLabel(configId)}</option>`).join('')}
            </select>
          </label>
        </div>
        <div class="g4-playtest-toolbar-group g42-preparation-controls" data-g4-preparation-controls data-testid="g42-preparation-controls" aria-label="Preparation Battle Groups">
          <section class="g42-group-panel primary" data-testid="g42-group-primary" aria-label="Primary Group">
            <header><strong>PRIMARY</strong><small>PRIMARY RALLY</small></header>
            <div class="g42-group-squads" data-g4-prep-group-squads="PRIMARY">${primaryCards}</div>
          </section>
          <section class="g42-group-panel secondary" data-testid="g42-group-secondary" aria-label="Secondary Group">
            <header><strong>SECONDARY</strong><small>SECONDARY RALLY</small></header>
            <div class="g42-group-squads" data-g4-prep-group-squads="SECONDARY">${secondaryCards}</div>
          </section>
          <button type="button" class="g42-start-attack" data-g4-action="START_ATTACK" data-testid="g42-start-attack">START ATTACK <small>ENTER</small></button>
        </div>
        <div class="g4-playtest-toolbar-group g42-combat-controls" data-g4-combat-controls data-testid="g42-combat-controls" aria-label="Contextual squad controls" hidden>
          <div class="g42-preset-controls" aria-label="Battle Group quick selection">
            <button type="button" data-g4-select-preset="ALL" data-testid="g42-select-all" aria-pressed="false">ALL</button>
            <button type="button" data-g4-select-preset="PRIMARY" data-testid="g42-select-primary" aria-pressed="false">PRIMARY</button>
            <button type="button" data-g4-select-preset="SECONDARY" data-testid="g42-select-secondary" aria-pressed="false">SECONDARY</button>
          </div>
          <div class="g42-combat-squad-cards" aria-label="Single squad override">${combatCards}</div>
          <div class="g42-explicit-orders" aria-label="Explicit squad orders">
            <button type="button" data-g4-action="HOLD" data-testid="g42-hold">HOLD <small>H</small></button>
            <button type="button" data-g4-action="RETREAT" data-testid="g42-retreat">RETREAT <small>R</small></button>
          </div>
        </div>
        <div class="g4-playtest-toolbar-group g4-runtime-status">
          <output data-g4-status>READY</output>
          <button type="button" data-g4-action="RESTART" data-testid="g42-restart">RESTART <small>ESC</small></button>
          <button type="button" data-g4-action="DEBUG" aria-pressed="false">DEBUG <small>D</small></button>
        </div>
      </nav>
      <section class="g4-debug-panel" data-g4-debug-panel hidden aria-label="G4 QA evidence tools">
        <div class="g4-debug-controls">
          <label>Route
            <select data-g4-qa-route>${ROUTES.map((route) => `<option value="${route}">${route}</option>`).join('')}</select>
          </label>
          <label>Rally Pair
            <select data-g4-qa-config>
              ${RALLY_CONFIG_IDS.map((configId) => `<option value="${configId}">${rallyConfigLabel(configId)}</option>`).join('')}
            </select>
          </label>
          <label>Milestone
            <select data-g4-qa-milestone>${MILESTONES.map((milestone) => `<option value="${milestone}">${milestone}</option>`).join('')}</select>
          </label>
          <button type="button" data-g4-qa-action="RUN_MILESTONE">RUN TO MILESTONE</button>
          <button type="button" data-g4-qa-action="RUN_ROUTE">RUN FULL ROUTE</button>
          <button type="button" data-g4-qa-action="RESUME_LIVE">RESUME LIVE</button>
          <button type="button" data-g4-qa-action="EXPORT">EXPORT PNG</button>
          <button type="button" data-g4-qa-action="TRACE">EXPORT TRACE</button>
        </div>
        <div class="g42-evidence-controls" aria-label="G4.2 evidence exports">${evidenceButtons}</div>
        <pre class="g4-debug-readout" data-g4-debug-readout></pre>
      </section>`;
    return shell;
  }

  private required<T extends Element = HTMLElement>(selector: string): T {
    const element = this.shell.querySelector<T>(selector);
    if (!element) throw new Error(`G4 playtest element not found: ${selector}`);
    return element;
  }
}

function defaultQaConfig(route: G4PlaythroughRoute): G4QaConfigId {
  return route === 'WORKSHOP_FIRST' || route === 'FEINT_SWITCH' ? 'EAST_SOUTH' : 'NORTH_WEST';
}

function findFormalRallyConfig(primaryRally: RallyId, secondaryRally: RallyId): Readonly<G3FormalHalfConfig> {
  const config = G3_FORMAL_RALLY_CONFIGS.find((candidate) =>
    candidate.primaryRally === primaryRally && candidate.secondaryRally === secondaryRally);
  if (!config) throw new Error(`Formal adjacent Rally configuration is missing: ${primaryRally} + ${secondaryRally}.`);
  return config;
}

function rallyConfigId(config: Readonly<G3FormalHalfConfig>): G4RallyConfigId {
  const id = `${shortRallyId(config.primaryRally)}_${shortRallyId(config.secondaryRally)}` as G4RallyConfigId;
  if (!RALLY_CONFIGS[id]) throw new RangeError(`Unsupported manual Rally configuration: ${id}.`);
  return id;
}

function rallyConfigLabel(configId: G4RallyConfigId): string {
  const [primary, secondary] = configId.split('_');
  return `PRIMARY ${primary} + SECONDARY ${secondary}`;
}

function shortRallyId(rallyId: RallyId): string {
  return rallyId.replace('_RALLY', '');
}

function timingProfileLabel(profile: G4TimingProfileId): string {
  if (profile === 'DEV_FAST_MATCH') return 'DEV_FAST · NOT RECORDABLE';
  if (profile === 'PLAYABILITY_TIMING_CANDIDATE_A') return 'CANDIDATE A · PRODUCT TEST';
  if (profile === 'LEGACY_REFERENCE') return 'LEGACY 30/420 · REFERENCE';
  return 'RELEASE 30/420 · COMPATIBILITY';
}

function roleLabel(role: GameplayRole): string {
  switch (role) {
    case 'infantry': return 'INFANTRY';
    case 'spearman': return 'SPEARMAN';
    case 'archer': return 'ARCHER';
    case 'shield': return 'SHIELD';
  }
}

function shortSquadLabel(squadId: string): string {
  if (squadId.includes('primary-1')) return 'I-1';
  if (squadId.includes('secondary-2')) return 'I-2';
  if (squadId.includes('spearman')) return 'S-1';
  if (squadId.includes('archer-primary')) return 'A-1';
  if (squadId.includes('archer-secondary')) return 'A-2';
  return 'SH-1';
}

function humanizeSquadId(squadId: string): string {
  return squadId.replace(/^blue-/, '').replaceAll('-', ' ').toUpperCase();
}

function formatSeconds(seconds: number): string {
  const safe = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(safe / 60).toString().padStart(2, '0');
  const remainder = (safe % 60).toString().padStart(2, '0');
  return `${minutes}:${remainder}`;
}

function safeFilename(filename: string): string {
  const safe = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  return safe.length > 0 ? safe : 'G4_EVIDENCE.bin';
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Canvas PNG export returned no data.'));
    }, 'image/png');
  });
}

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
