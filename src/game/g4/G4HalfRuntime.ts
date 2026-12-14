import type { ActorBoundCommandPort } from '../g1/ControlSimulation';
import { isGroundPointWalkable } from '../g1/groundNavigation';
import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import type { CommandResult, GameplayCommand, Point, SquadState } from '../g1/types';
import { FRONTIER_VILLAGE_MAP, pointDistance } from '../g2/FrontierVillageMap';
import { validateRallyDeployment } from '../g2/FrontierVillageHalf';
import type { MapGameplayDefinition, ObjectiveId, RallyId } from '../g2/types';
import { G3_ATTACKER_ROSTER } from '../g3/G3DefenseFixture';
import {
  G3_COMMAND_POINT_RULES,
  G3_REINFORCEMENT_RULES,
  type G3FormalHalfConfig,
} from '../g3/G3DefenseConfig';
import { G3DefenseRuntime } from '../g3/G3DefenseRuntime';
import type { DefenseAssignment, G3CommandResult } from '../g3/types';
import {
  calculateG4Score,
  getG4TimingProfile,
  objectiveOwner,
} from './G4FirstPlayableConfig';
import type {
  G4DeploymentResult,
  G4CombatDeploymentResult,
  G4DeploymentMode,
  G4DeploymentPoolSnapshot,
  G4FullTrace,
  G4HalfPhase,
  G4HalfResult,
  G4HalfSnapshot,
  G4PlaythroughMetrics,
  G4PlaythroughRoute,
  G4PlayabilityTuningOverride,
  G4SecondaryEffectTelemetry,
  G4SecondaryEffectTelemetryByObjective,
  G4SecondaryObjectiveId,
  G4TimingProfile,
  G4TimingProfileId,
  G4TraceEvent,
  G4TraceEventKind,
} from './types';

const FIXED_STEP_SECONDS = 0.05;
const RESPONSE_ASSIGNMENTS = new Set<DefenseAssignment['kind']>([
  'RESPOND',
  'BOUNDED_PURSUIT',
  'COMMAND_EMERGENCY',
]);
const SECONDARY_OBJECTIVE_IDS: readonly G4SecondaryObjectiveId[] = Object.freeze([
  'BARRACKS',
  'WORKSHOP',
  'GRANARY',
]);

interface MutableSecondaryEffectTelemetry {
  objectiveId: G4SecondaryObjectiveId;
  activatedAt: number | null;
  remainingCombatTimeAtActivation: number | null;
  currentlyActive: boolean;
  activationCount: number;
  activePeriodStartedAt: number | null;
  accumulatedActiveSeconds: number;
  reinforcementSpawnsAfterActivation: number;
  additionalCpSpent: number;
  cpRegenDenied: number;
  cpBlockedAttemptCount: number;
  reinforcementWaitSeconds: number;
  reinforcementWaitStartedAt: number | null;
  observedReinforcementIntervals: number[];
  additionalCooldownScheduled: number;
}

export interface G4HalfRuntimeOptions {
  config: G3FormalHalfConfig;
  mapDefinition?: Readonly<MapGameplayDefinition>;
  timingProfile?: G4TimingProfileId;
  aiEnabled?: boolean;
  /** Defaults to the established G4.2 RTS preparation/deployment behavior. */
  deploymentMode?: G4DeploymentMode;
  playthroughRoute?: G4PlaythroughRoute | null;
  /** Automation-only candidate comparison; production UI should use the frozen profile unchanged. */
  tuningOverride?: Readonly<G4PlayabilityTuningOverride>;
}

export class G4HalfRuntime {
  private readonly config: G3FormalHalfConfig;
  private readonly timing: Readonly<G4TimingProfile>;
  private readonly aiEnabled: boolean;
  private readonly deploymentMode: G4DeploymentMode;
  private readonly mapDefinition: Readonly<MapGameplayDefinition>;
  private readonly deployments = new Map<string, RallyId>();
  private readonly combatDeploymentCommandIds = new Set<string>();
  private readonly events: G4TraceEvent[] = [];
  private readonly deadAttackers = new Set<string>();
  private readonly deadDefenders = new Set<string>();
  private readonly capturedSecondaries = new Set<ObjectiveId>();
  private readonly secondaryCaptureOrder: ObjectiveId[] = [];
  private readonly activeReserveResponses = new Set<string>();
  private readonly pendingPlayerResults: CommandResult[] = [];
  private readonly pendingPlayerCommandKinds = new Map<string, GameplayCommand['kind']>();
  private readonly immediatePlayerResultIds = new Set<string>();
  private runtime: G3DefenseRuntime;
  private playerPort: ReturnType<G3DefenseRuntime['createCommandPort']>;
  private phase: G4HalfPhase = 'PREPARATION';
  private preparationTicks = 0;
  private combatTicks = 0;
  private tick = 0;
  private sequence = 0;
  private result: G4HalfResult | null = null;
  private commandCaptureStartedAt: number | null = null;
  private reinforcementCount = 0;
  private aiReserveResponses = 0;
  private countedG3TraceSequence = 0;
  private usedHold = false;
  private usedRetreat = false;
  private readonly secondaryEffects = createSecondaryEffectState();
  private previousRedCommandPoints = 0;
  private lastReinforcementSpawnAt: number | null = null;

  public constructor(private readonly options: G4HalfRuntimeOptions) {
    this.config = { ...options.config };
    this.timing = applyTuningOverride(
      getG4TimingProfile(options.timingProfile ?? 'PLAYABILITY_TIMING_CANDIDATE_A'),
      options.tuningOverride,
    );
    this.aiEnabled = options.aiEnabled ?? true;
    this.deploymentMode = options.deploymentMode ?? 'RTS_PREASSIGNED';
    this.mapDefinition = options.mapDefinition ?? FRONTIER_VILLAGE_MAP;
    this.runtime = this.createRuntime();
    this.playerPort = this.runtime.createCommandPort('local-player');
    this.record('PREPARATION_STARTED', 'Attack-half preparation started.', {
      preparationSeconds: this.timing.preparationSeconds,
      combatSeconds: this.timing.combatSeconds,
      timingProfile: this.timing.id,
      tuningStatus: this.timing.tuningStatus,
      combatDamageMultiplier: this.timing.combatDamageMultiplier,
      baseReinforcementCooldownSeconds: this.timing.baseReinforcementCooldownSeconds,
      secondaryModifiers: { ...this.timing.secondaryModifiers },
    });
  }

  public getPhase(): G4HalfPhase {
    return this.phase;
  }

  public deploySquad(squadId: string, rallyId: RallyId): G4DeploymentResult {
    if (this.deploymentMode !== 'RTS_PREASSIGNED') {
      return this.deploymentResult(false, 'MODE_NOT_ALLOWED', squadId, rallyId);
    }
    if (this.phase !== 'PREPARATION') return this.deploymentResult(false, 'NOT_PREPARATION', squadId, rallyId);
    if (!G3_ATTACKER_ROSTER.some((entry) => entry.squadId === squadId)) {
      return this.deploymentResult(false, 'UNKNOWN_SQUAD', squadId, rallyId);
    }
    if (rallyId !== this.config.primaryRally && rallyId !== this.config.secondaryRally) {
      return this.deploymentResult(false, 'INACTIVE_RALLY', squadId, rallyId);
    }
    this.deployments.set(squadId, rallyId);
    this.record('DEPLOYMENT_ASSIGNED', `${squadId} assigned to ${rallyId}.`, { squadId, rallyId });
    return this.deploymentResult(true, 'OK', squadId, rallyId);
  }

  /**
   * Opt-in deployment-battle authority. A successful request consumes one of
   * the frozen six attacker squads and enters it through Simulation without a
   * command-point spend. The established RTS mode cannot call this path.
   */
  public deployCombatSquad(
    commandId: string,
    squadId: string,
    rallyId: RallyId,
    position: Readonly<Point>,
  ): Readonly<G4CombatDeploymentResult> {
    if (this.deploymentMode !== 'DEFERRED_POOL') {
      return this.combatDeploymentResult(false, 'MODE_NOT_ALLOWED', commandId, squadId, rallyId, null);
    }
    if (!commandId.trim()) {
      return this.combatDeploymentResult(false, 'INVALID_COMMAND_ID', commandId, squadId, rallyId, null);
    }
    if (this.combatDeploymentCommandIds.has(commandId)) {
      return this.combatDeploymentResult(false, 'DUPLICATE_COMMAND', commandId, squadId, rallyId, null);
    }
    this.combatDeploymentCommandIds.add(commandId);
    if (this.phase !== 'COMBAT') {
      return this.combatDeploymentResult(false, 'NOT_COMBAT', commandId, squadId, rallyId, null);
    }

    const roster = G3_ATTACKER_ROSTER.find((entry) => entry.squadId === squadId);
    if (!roster) {
      return this.combatDeploymentResult(false, 'UNKNOWN_SQUAD', commandId, squadId, rallyId, null);
    }
    if (this.deployments.has(squadId)
      || this.runtime.getSnapshot().control.squads.some((squad) => squad.squadId === squadId)) {
      return this.combatDeploymentResult(false, 'SQUAD_UNAVAILABLE', commandId, squadId, rallyId, null);
    }
    if (!isFinitePoint(position)) {
      return this.combatDeploymentResult(false, 'INVALID_POSITION', commandId, squadId, rallyId, null);
    }

    const deployment = validateRallyDeployment(this.config, {
      squadId,
      faction: 'BLUE',
      role: roster.role,
      rallyId,
      position: { ...position },
    }, this.mapDefinition);
    if (deployment.reasonCode === 'INACTIVE_RALLY') {
      return this.combatDeploymentResult(false, 'INACTIVE_RALLY', commandId, squadId, rallyId, null);
    }
    if (deployment.reasonCode === 'OUTSIDE_DEPLOYMENT_ZONE') {
      return this.combatDeploymentResult(false, 'OUTSIDE_DEPLOYMENT_ZONE', commandId, squadId, rallyId, null);
    }
    const role = G1_ROLE_DEFINITIONS[roster.role];
    if (!deployment.accepted
      || !isGroundPointWalkable(this.mapDefinition.groundNavigation, position, role.radius)) {
      return this.combatDeploymentResult(false, 'INVALID_POSITION', commandId, squadId, rallyId, null);
    }
    const occupied = this.runtime.getSnapshot().control.squads.some((squad) => squad.alive
      && pointDistance(position, squad.position)
        < role.radius + G1_ROLE_DEFINITIONS[squad.role].radius + 4);
    if (occupied) {
      return this.combatDeploymentResult(false, 'POSITION_BLOCKED', commandId, squadId, rallyId, null);
    }

    const squad = createCombatDeploymentSquad(roster, rallyId, position, this.mapDefinition);
    if (!this.runtime.systemSpawnAttackerSquad(rallyId, squad)) {
      return this.combatDeploymentResult(false, 'SPAWN_REJECTED', commandId, squadId, rallyId, null);
    }
    this.deployments.set(squadId, rallyId);
    this.record('COMBAT_SQUAD_DEPLOYED', `${squadId} entered combat through ${rallyId}.`, {
      commandId,
      squadId,
      role: roster.role,
      rallyId,
      position: { ...position },
    });
    return this.combatDeploymentResult(true, 'OK', commandId, squadId, rallyId, position);
  }

  public getDeploymentPoolSnapshot(): Readonly<G4DeploymentPoolSnapshot> {
    return this.buildDeploymentPoolSnapshot(this.runtime.getSnapshot().control.squads);
  }

  public startEarly(): boolean {
    if (this.phase !== 'PREPARATION') return false;
    this.record('EARLY_START', 'Player ended preparation early without changing combat duration or resources.');
    this.startCombat();
    return true;
  }

  public step(dt = FIXED_STEP_SECONDS): void {
    if (Math.abs(dt - FIXED_STEP_SECONDS) > Number.EPSILON) {
      throw new RangeError('G4HalfRuntime requires a fixed 50ms step.');
    }
    if (this.phase === 'RESULT') return;
    this.tick += 1;
    if (this.phase === 'PREPARATION') {
      this.preparationTicks = Math.min(this.preparationTickLimit(), this.preparationTicks + 1);
      if (this.preparationTicks >= this.preparationTickLimit()) this.startCombat();
      return;
    }

    this.runtime.step(dt);
    this.combatTicks = Math.min(this.combatTickLimit(), this.combatTicks + 1);
    this.collectRuntimeResults();
    this.updateTelemetry();
    const snapshot = this.runtime.getSnapshot();
    if (snapshot.halfStatus === 'CORE_SUCCESS') {
      this.finish('CORE_SUCCESS');
    } else if (this.combatTicks >= this.combatTickLimit()) {
      this.finish('TIMEOUT');
    }
  }

  public createPlayerCommandPort(): ActorBoundCommandPort {
    return Object.freeze({
      actorId: 'local-player',
      faction: 'BLUE' as const,
      getCurrentTick: (): number => this.tick,
      issue: (commandId: string, command: GameplayCommand, issuedTick = this.tick): CommandResult | null => {
        if (this.phase !== 'COMBAT') {
          const rejected = this.commandResult(
            commandId,
            false,
            'COMMAND_NOT_ALLOWED',
            this.phase === 'RESULT' ? 'The attack half has ended.' : 'Gameplay commands begin after preparation.',
          );
          this.recordPlayerResult(rejected);
          return rejected;
        }
        this.pendingPlayerCommandKinds.set(commandId, command.kind);
        this.record('PLAYER_COMMAND_ISSUED', `${command.kind} issued for ${command.squadId}.`, {
          commandId,
          issuedTick,
          command: cloneCommand(command),
        });
        const result = this.playerPort.issue(commandId, cloneCommand(command), this.playerPort.getCurrentTick());
        if (result) {
          const converted = toCommandResult(result);
          this.applyAcceptedCommandUsage(converted);
          this.immediatePlayerResultIds.add(commandId);
          this.recordPlayerResult(converted);
          return converted;
        }
        return null;
      },
    });
  }

  public drainCommandResults(): CommandResult[] {
    return this.pendingPlayerResults.splice(0, this.pendingPlayerResults.length).map((result) => ({
      ...result,
      affectedEntityIds: result.affectedEntityIds ? [...result.affectedEntityIds] : undefined,
    }));
  }

  public getSnapshot(): Readonly<G4HalfSnapshot> {
    const runtime = this.runtime.getSnapshot();
    const preparationElapsed = secondsForTicks(this.preparationTicks);
    const combatElapsed = secondsForTicks(this.combatTicks);
    const preview = this.result?.attackerScore
      ?? calculateG4Score('TIMEOUT', runtime, combatElapsed, this.timing.combatSeconds).attackerScore;
    const metrics: G4PlaythroughMetrics = {
      route: this.options.playthroughRoute ?? null,
      rallyPair: `${this.config.primaryRally}+${this.config.secondaryRally}`,
      primaryRally: this.config.primaryRally,
      secondaryRally: this.config.secondaryRally,
      secondaryCaptureOrder: [...this.secondaryCaptureOrder],
      commandCaptureStartedAt: this.commandCaptureStartedAt,
      usedHold: this.usedHold,
      usedRetreat: this.usedRetreat,
      secondaryEffects: this.getSecondaryEffectTelemetry(combatElapsed),
    };
    return deepFreeze({
      phase: this.phase,
      deploymentPool: this.buildDeploymentPoolSnapshot(runtime.control.squads),
      timing: { ...this.timing },
      preparationElapsed,
      remainingPreparationTime: Math.max(0, this.timing.preparationSeconds - preparationElapsed),
      combatElapsed,
      remainingCombatTime: Math.max(0, this.timing.combatSeconds - combatElapsed),
      currentAttackerScorePreview: preview,
      deployments: G3_ATTACKER_ROSTER.map((entry) => ({
        squadId: entry.squadId,
        role: entry.role,
        rallyId: this.deployments.get(entry.squadId) ?? null,
      })),
      runtime,
      result: this.result ? { ...this.result } : null,
      metrics,
    });
  }

  public getAIDebugView() {
    return this.runtime.getAIDebugView();
  }

  public getPlayerObservation() {
    return this.runtime.getObservation('BLUE');
  }

  public getFullTrace(): Readonly<G4FullTrace> {
    const snapshot = this.getSnapshot();
    return deepFreeze({
      mapId: 'MAP01_FRONTIER_VILLAGE' as const,
      timingProfile: this.timing.id,
      config: { primaryRally: this.config.primaryRally, secondaryRally: this.config.secondaryRally },
      metrics: structuredClone(snapshot.metrics),
      result: this.result ? { ...this.result } : null,
      g4Events: this.events.map((event) => ({ ...event, details: event.details ? { ...event.details } : undefined })),
      g3Events: this.runtime.getRuntimeTrace(),
    });
  }

  public getReleaseMatchRecord(): Readonly<G4HalfResult> | null {
    return this.timing.releaseRecordEligible && this.result ? deepFreeze({ ...this.result }) : null;
  }

  private startCombat(): void {
    if (this.deploymentMode === 'RTS_PREASSIGNED') this.assignUndeployedSquads();
    this.runtime = this.createRuntime(Object.fromEntries(this.deployments));
    this.playerPort = this.runtime.createCommandPort('local-player');
    this.phase = 'COMBAT';
    this.combatTicks = 0;
    this.countedG3TraceSequence = 0;
    this.activeReserveResponses.clear();
    this.previousRedCommandPoints = this.runtime.getSnapshot().control.commandPoints.RED.current;
    this.lastReinforcementSpawnAt = null;
    this.record('COMBAT_STARTED', 'Combat timer started from its full configured duration.', {
      combatSeconds: this.timing.combatSeconds,
      blueCommandPoints: this.runtime.getSnapshot().control.commandPoints.BLUE.current,
      redCommandPoints: this.runtime.getSnapshot().control.commandPoints.RED.current,
      combatDamageMultiplier: this.timing.combatDamageMultiplier,
      baseReinforcementCooldownSeconds: this.timing.baseReinforcementCooldownSeconds,
      tuningStatus: this.timing.tuningStatus,
      secondaryModifiers: { ...this.timing.secondaryModifiers },
    });
  }

  private assignUndeployedSquads(): void {
    for (const entry of G3_ATTACKER_ROSTER) {
      if (this.deployments.has(entry.squadId)) continue;
      const rallyId = entry.deployment === 'PRIMARY' ? this.config.primaryRally : this.config.secondaryRally;
      this.deployments.set(entry.squadId, rallyId);
      this.record('DEPLOYMENT_ASSIGNED', `${entry.squadId} auto-assigned at preparation end.`, {
        squadId: entry.squadId,
        rallyId,
        automatic: true,
      });
    }
  }

  private createRuntime(attackerDeploymentRallies: Readonly<Partial<Record<string, RallyId>>> = {}): G3DefenseRuntime {
    return new G3DefenseRuntime({
      config: this.config,
      mapDefinition: this.mapDefinition,
      aiEnabled: this.aiEnabled,
      attackerDeploymentRallies,
      combatDamageMultiplier: this.timing.combatDamageMultiplier,
      secondaryLostModifiers: this.timing.secondaryModifiers,
      baseReinforcementCooldownSeconds: this.timing.baseReinforcementCooldownSeconds,
      deferAttackerDeployment: this.deploymentMode === 'DEFERRED_POOL',
    });
  }

  private buildDeploymentPoolSnapshot(
    squads: readonly Readonly<SquadState>[],
  ): Readonly<G4DeploymentPoolSnapshot> {
    const entries = G3_ATTACKER_ROSTER.map((roster) => {
      const squad = squads.find((candidate) => candidate.squadId === roster.squadId);
      const deployed = this.deploymentMode === 'RTS_PREASSIGNED' || this.deployments.has(roster.squadId);
      if (!deployed) {
        if (squad) throw new Error(`Deferred deployment invariant failed: ${roster.squadId} exists in reserve.`);
        return { squadId: roster.squadId, role: roster.role, status: 'RESERVE' as const, rallyId: null };
      }
      if (!squad) throw new Error(`Deployment invariant failed: ${roster.squadId} is missing from Simulation.`);
      return {
        squadId: roster.squadId,
        role: roster.role,
        status: squad.alive ? 'ALIVE' as const : 'DEAD' as const,
        rallyId: this.deployments.get(roster.squadId) ?? null,
      };
    });
    const reserve = entries.filter((entry) => entry.status === 'RESERVE').length;
    const alive = entries.filter((entry) => entry.status === 'ALIVE').length;
    const dead = entries.filter((entry) => entry.status === 'DEAD').length;
    if (reserve + alive + dead !== G3_ATTACKER_ROSTER.length) {
      throw new Error('Deployment pool conservation invariant failed.');
    }
    return deepFreeze({
      mode: this.deploymentMode,
      total: G3_ATTACKER_ROSTER.length,
      reserve,
      alive,
      dead,
      entries,
    });
  }

  private collectRuntimeResults(): void {
    for (const result of this.runtime.drainCommandResults()) {
      if (!result.commandId.startsWith('local-player:') && !result.commandId.startsWith('g4-player:')) continue;
      if (this.immediatePlayerResultIds.delete(result.commandId)) continue;
      const converted = toCommandResult(result);
      this.applyAcceptedCommandUsage(converted);
      this.pendingPlayerResults.push(converted);
      this.recordPlayerResult(converted);
    }
  }

  private updateTelemetry(): void {
    const snapshot = this.runtime.getSnapshot();
    const combatElapsed = secondsForTicks(this.combatTicks);
    for (const squad of snapshot.control.squads) {
      if (squad.alive) continue;
      const target = squad.faction === snapshot.config.attackerFaction ? this.deadAttackers : this.deadDefenders;
      if (target.has(squad.squadId)) continue;
      target.add(squad.squadId);
      this.record('SQUAD_LOST', `${squad.faction} lost ${squad.squadId}.`, {
        squadId: squad.squadId,
        faction: squad.faction,
        role: squad.role,
      });
    }
    for (const objective of snapshot.objectives) {
      if (objective.kind === 'SECONDARY' && isSecondaryObjectiveId(objective.id)) {
        const attackerOwns = objective.owner === snapshot.config.attackerFaction;
        if (attackerOwns && !this.capturedSecondaries.has(objective.id)) {
          this.capturedSecondaries.add(objective.id);
          this.secondaryCaptureOrder.push(objective.id);
          this.record('SECONDARY_CAPTURED', `${objective.id} captured by attacker.`, { objectiveId: objective.id });
        }
        if (attackerOwns) this.activateSecondaryEffect(objective.id, combatElapsed);
        else this.deactivateSecondaryEffect(objective.id, combatElapsed);
      }
      if (objective.id === 'COMMAND' && this.commandCaptureStartedAt === null
        && objective.capturingFaction === snapshot.config.attackerFaction && objective.captureProgress > 0) {
        this.commandCaptureStartedAt = secondsForTicks(this.combatTicks);
        this.record('COMMAND_CAPTURE_STARTED', 'Attacker began capturing Command.', {
          combatElapsed: secondsForTicks(this.combatTicks),
        });
      }
    }

    const newEvents = this.runtime.getRuntimeTrace().filter((event) => event.sequence > this.countedG3TraceSequence);
    let reinforcementCpSpentThisStep = 0;
    for (const event of newEvents) {
      this.countedG3TraceSequence = Math.max(this.countedG3TraceSequence, event.sequence);
      if (event.kind === 'REINFORCEMENT_SPAWNED') {
        this.reinforcementCount += 1;
        reinforcementCpSpentThisStep += numericTraceDetail(event.details.cost);
        this.observeReinforcement(event.timeSeconds, event.details);
      } else if (event.kind === 'GAMEPLAY_COMMAND_RESULT'
        && event.details.reasonCode === 'NOT_ENOUGH_RESOURCE') {
        this.observeTunedCostBlock(event.timeSeconds);
      }
    }
    this.measureWorkshopCpRegen(snapshot, reinforcementCpSpentThisStep);
    const assignments = this.runtime.getAIDebugView().assignments;
    const respondingNow = new Set(assignments.filter((assignment) =>
      assignment.postId === 'CENTRAL_RESERVE' && RESPONSE_ASSIGNMENTS.has(assignment.kind))
      .map((assignment) => assignment.squadId));
    for (const squadId of respondingNow) {
      if (this.activeReserveResponses.has(squadId)) continue;
      this.aiReserveResponses += 1;
      this.record('AI_RESERVE_RESPONSE', `${squadId} entered a reserve response assignment.`, { squadId });
    }
    this.activeReserveResponses.clear();
    for (const squadId of respondingNow) this.activeReserveResponses.add(squadId);
  }

  private finish(reason: G4HalfResult['reason']): void {
    if (this.phase === 'RESULT') return;
    const snapshot = this.runtime.getSnapshot();
    const elapsedCombatTime = secondsForTicks(this.combatTicks);
    const score = calculateG4Score(reason, snapshot, elapsedCombatTime, this.timing.combatSeconds);
    const command = snapshot.objectives.find((objective) => objective.id === 'COMMAND');
    this.result = deepFreeze({
      reason,
      timingProfile: this.timing.id,
      releaseRecordEligible: this.timing.releaseRecordEligible,
      elapsedCombatTime,
      remainingCombatTime: Math.max(0, this.timing.combatSeconds - elapsedCombatTime),
      ...score,
      barracksOwner: objectiveOwner(snapshot, 'BARRACKS'),
      workshopOwner: objectiveOwner(snapshot, 'WORKSHOP'),
      granaryOwner: objectiveOwner(snapshot, 'GRANARY'),
      commandProgress: reason === 'CORE_SUCCESS' ? 1 : command?.captureProgress ?? 0,
      attackerLosses: this.deadAttackers.size,
      defenderLosses: this.deadDefenders.size,
      reinforcementCount: this.reinforcementCount,
      aiReserveResponses: this.aiReserveResponses,
      secondaryEffects: this.getSecondaryEffectTelemetry(elapsedCombatTime),
    });
    this.phase = 'RESULT';
    this.record('HALF_RESULT', `${reason} ended the attack half.`, { ...this.result });
  }

  private recordPlayerResult(result: Readonly<CommandResult>): void {
    this.record('PLAYER_COMMAND_RESULT', `${result.commandId}: ${result.reasonCode}.`, {
      commandId: result.commandId,
      accepted: result.accepted,
      reasonCode: result.reasonCode,
      appliedTick: result.appliedTick,
    });
  }

  private activateSecondaryEffect(objectiveId: G4SecondaryObjectiveId, combatElapsed: number): void {
    const effect = this.secondaryEffects[objectiveId];
    if (effect.currentlyActive) return;
    if (effect.activatedAt === null) {
      effect.activatedAt = combatElapsed;
      effect.remainingCombatTimeAtActivation = roundMetric(
        Math.max(0, this.timing.combatSeconds - combatElapsed),
      );
    }
    effect.currentlyActive = true;
    effect.activationCount += 1;
    effect.activePeriodStartedAt = combatElapsed;
    this.record('SECONDARY_EFFECT_ACTIVATED', `${objectiveId} candidate effect activated.`, {
      objectiveId,
      activatedAt: combatElapsed,
      firstActivatedAt: effect.activatedAt,
      remainingCombatTimeAtFirstActivation: effect.remainingCombatTimeAtActivation,
      activationCount: effect.activationCount,
      configuredModifier: secondaryConfiguredModifier(objectiveId, this.timing),
    });
  }

  private deactivateSecondaryEffect(objectiveId: G4SecondaryObjectiveId, combatElapsed: number): void {
    const effect = this.secondaryEffects[objectiveId];
    if (!effect.currentlyActive) return;
    if (effect.activePeriodStartedAt !== null) {
      effect.accumulatedActiveSeconds = roundMetric(
        effect.accumulatedActiveSeconds + Math.max(0, combatElapsed - effect.activePeriodStartedAt),
      );
    }
    effect.currentlyActive = false;
    effect.activePeriodStartedAt = null;
    if (objectiveId === 'BARRACKS' && effect.reinforcementWaitStartedAt !== null) {
      effect.reinforcementWaitSeconds = roundMetric(
        effect.reinforcementWaitSeconds + Math.max(0, combatElapsed - effect.reinforcementWaitStartedAt),
      );
      effect.reinforcementWaitStartedAt = null;
    }
  }

  private observeReinforcement(
    spawnAt: number,
    details: Readonly<Record<string, string | number | boolean | null>>,
  ): void {
    const cost = numericTraceDetail(details.cost);
    const cooldownSeconds = numericTraceDetail(details.cooldownSeconds);
    for (const objectiveId of SECONDARY_OBJECTIVE_IDS) {
      const effect = this.secondaryEffects[objectiveId];
      if (!effect.currentlyActive || effect.activePeriodStartedAt === null
        || spawnAt + Number.EPSILON < effect.activePeriodStartedAt) continue;
      effect.reinforcementSpawnsAfterActivation += 1;
    }

    const barracks = this.secondaryEffects.BARRACKS;
    if (barracks.currentlyActive && barracks.activePeriodStartedAt !== null
      && spawnAt + Number.EPSILON >= barracks.activePeriodStartedAt) {
      barracks.additionalCpSpent = roundMetric(
        barracks.additionalCpSpent + Math.max(0, cost - G3_REINFORCEMENT_RULES.baseCost),
      );
      if (barracks.reinforcementWaitStartedAt !== null) {
        barracks.reinforcementWaitSeconds = roundMetric(
          barracks.reinforcementWaitSeconds
            + Math.max(0, spawnAt - barracks.reinforcementWaitStartedAt),
        );
        barracks.reinforcementWaitStartedAt = null;
      }
    }

    const granary = this.secondaryEffects.GRANARY;
    if (granary.currentlyActive && granary.activePeriodStartedAt !== null
      && spawnAt + Number.EPSILON >= granary.activePeriodStartedAt) {
      granary.additionalCooldownScheduled = roundMetric(
        granary.additionalCooldownScheduled
          + Math.max(0, cooldownSeconds - this.timing.baseReinforcementCooldownSeconds),
      );
      if (this.lastReinforcementSpawnAt !== null
        && this.lastReinforcementSpawnAt + Number.EPSILON >= granary.activePeriodStartedAt) {
        granary.observedReinforcementIntervals.push(roundMetric(spawnAt - this.lastReinforcementSpawnAt));
      }
    }
    this.lastReinforcementSpawnAt = spawnAt;
    this.record('REINFORCEMENT_OBSERVED', 'Reinforcement telemetry recorded.', {
      spawnAt: roundMetric(spawnAt),
      cost,
      cooldownSeconds,
      barracksEffectActive: barracks.currentlyActive,
      granaryEffectActive: granary.currentlyActive,
    });
  }

  private observeTunedCostBlock(rejectedAt: number): void {
    const barracks = this.secondaryEffects.BARRACKS;
    if (!barracks.currentlyActive || barracks.activePeriodStartedAt === null
      || rejectedAt + Number.EPSILON < barracks.activePeriodStartedAt) return;
    barracks.cpBlockedAttemptCount += 1;
    if (barracks.reinforcementWaitStartedAt === null) barracks.reinforcementWaitStartedAt = rejectedAt;
  }

  private measureWorkshopCpRegen(
    snapshot: ReturnType<G3DefenseRuntime['getSnapshot']>,
    reinforcementCpSpentThisStep: number,
  ): void {
    const workshop = this.secondaryEffects.WORKSHOP;
    const current = snapshot.control.commandPoints.RED.current;
    if (workshop.currentlyActive) {
      const afterSpend = Math.max(0, this.previousRedCommandPoints - reinforcementCpSpentThisStep);
      const maximum = snapshot.control.commandPoints.RED.max;
      const actualRegenApplied = Math.max(0, current - afterSpend);
      const baselineRegenApplied = Math.max(0, Math.min(
        G3_COMMAND_POINT_RULES.baseRegenPerSecond * FIXED_STEP_SECONDS,
        maximum - afterSpend,
      ));
      workshop.cpRegenDenied = roundMetric(
        workshop.cpRegenDenied + Math.max(0, baselineRegenApplied - actualRegenApplied),
      );
    }
    this.previousRedCommandPoints = current;
  }

  private getSecondaryEffectTelemetry(combatElapsed: number): G4SecondaryEffectTelemetryByObjective {
    return deepFreeze(Object.fromEntries(SECONDARY_OBJECTIVE_IDS.map((objectiveId) => {
      const state = this.secondaryEffects[objectiveId];
      const telemetry: G4SecondaryEffectTelemetry = {
        objectiveId,
        activatedAt: state.activatedAt,
        remainingCombatTimeAtActivation: state.remainingCombatTimeAtActivation,
        currentlyActive: state.currentlyActive,
        activationCount: state.activationCount,
        activeSeconds: roundMetric(
          state.accumulatedActiveSeconds
            + (!state.currentlyActive || state.activePeriodStartedAt === null
              ? 0
              : Math.max(0, combatElapsed - state.activePeriodStartedAt)),
        ),
        reinforcementSpawnsAfterActivation: state.reinforcementSpawnsAfterActivation,
        additionalCpSpent: roundMetric(state.additionalCpSpent),
        cpBlockedAttemptCount: state.cpBlockedAttemptCount,
        reinforcementWaitSeconds: roundMetric(
          state.reinforcementWaitSeconds
            + (state.reinforcementWaitStartedAt === null
              ? 0
              : Math.max(0, combatElapsed - state.reinforcementWaitStartedAt)),
        ),
        cpRegenDenied: roundMetric(state.cpRegenDenied),
        observedReinforcementIntervals: [...state.observedReinforcementIntervals],
        additionalCooldownScheduled: roundMetric(state.additionalCooldownScheduled),
      };
      return [objectiveId, telemetry];
    })) as Record<G4SecondaryObjectiveId, G4SecondaryEffectTelemetry>);
  }

  private applyAcceptedCommandUsage(result: Readonly<CommandResult>): void {
    const kind = this.pendingPlayerCommandKinds.get(result.commandId);
    this.pendingPlayerCommandKinds.delete(result.commandId);
    if (!result.accepted) return;
    if (kind === 'HOLD') this.usedHold = true;
    if (kind === 'RETREAT') this.usedRetreat = true;
  }

  private record(kind: G4TraceEventKind, message: string, details?: Record<string, unknown>): void {
    this.sequence += 1;
    this.events.push(deepFreeze({
      sequence: this.sequence,
      tick: this.tick,
      timeSeconds: secondsForTicks(this.tick),
      kind,
      message,
      details: details ? structuredClone(details) : undefined,
    }));
  }

  private deploymentResult(
    accepted: boolean,
    reasonCode: G4DeploymentResult['reasonCode'],
    squadId: string,
    rallyId: RallyId,
  ): G4DeploymentResult {
    return { accepted, reasonCode, squadId, rallyId };
  }

  private combatDeploymentResult(
    accepted: boolean,
    reasonCode: G4CombatDeploymentResult['reasonCode'],
    commandId: string,
    squadId: string,
    rallyId: RallyId,
    position: Readonly<Point> | null,
  ): Readonly<G4CombatDeploymentResult> {
    return deepFreeze({
      accepted,
      reasonCode,
      commandId,
      squadId,
      rallyId,
      position: position ? { ...position } : null,
      appliedTick: this.tick,
    });
  }

  private commandResult(
    commandId: string,
    accepted: boolean,
    reasonCode: CommandResult['reasonCode'],
    debugMessage: string,
  ): CommandResult {
    return { accepted, commandId, reasonCode, debugMessage, appliedTick: this.tick };
  }

  private preparationTickLimit(): number {
    return Math.round(this.timing.preparationSeconds / FIXED_STEP_SECONDS);
  }

  private combatTickLimit(): number {
    return Math.round(this.timing.combatSeconds / FIXED_STEP_SECONDS);
  }
}

function toCommandResult(result: Readonly<G3CommandResult>): CommandResult {
  return {
    accepted: result.accepted,
    commandId: result.commandId,
    reasonCode: result.reasonCode as CommandResult['reasonCode'],
    debugMessage: result.debugMessage,
    appliedTick: result.appliedTick,
    affectedEntityIds: result.affectedEntityIds ? [...result.affectedEntityIds] : undefined,
  };
}

function createCombatDeploymentSquad(
  roster: (typeof G3_ATTACKER_ROSTER)[number],
  rallyId: RallyId,
  position: Readonly<Point>,
  mapDefinition: Readonly<MapGameplayDefinition>,
): SquadState {
  const definition = G1_ROLE_DEFINITIONS[roster.role];
  return {
    squadId: roster.squadId,
    memberIds: Array.from(
      { length: definition.maxMembers },
      (_, index) => `${roster.squadId}-member-${index + 1}`,
    ),
    faction: 'BLUE',
    role: roster.role,
    alive: true,
    hp: definition.maxHp,
    maxHp: definition.maxHp,
    position: { ...position },
    order: 'IDLE',
    path: [],
    target: null,
    holdAnchor: null,
    rally: { ...mapDefinition.rallies[rallyId].anchor },
    cooldown: 0,
  };
}

function cloneCommand(command: GameplayCommand): GameplayCommand {
  return command.kind === 'MOVE' ? { ...command, target: { ...command.target } } : { ...command };
}

function isFinitePoint(point: Readonly<Point>): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}

function secondsForTicks(ticks: number): number {
  return Number((ticks * FIXED_STEP_SECONDS).toFixed(2));
}

function createSecondaryEffectState(): Record<G4SecondaryObjectiveId, MutableSecondaryEffectTelemetry> {
  const create = (objectiveId: G4SecondaryObjectiveId): MutableSecondaryEffectTelemetry => ({
    objectiveId,
    activatedAt: null,
    remainingCombatTimeAtActivation: null,
    currentlyActive: false,
    activationCount: 0,
    activePeriodStartedAt: null,
    accumulatedActiveSeconds: 0,
    reinforcementSpawnsAfterActivation: 0,
    additionalCpSpent: 0,
    cpBlockedAttemptCount: 0,
    reinforcementWaitSeconds: 0,
    reinforcementWaitStartedAt: null,
    cpRegenDenied: 0,
    observedReinforcementIntervals: [],
    additionalCooldownScheduled: 0,
  });
  return {
    BARRACKS: create('BARRACKS'),
    WORKSHOP: create('WORKSHOP'),
    GRANARY: create('GRANARY'),
  };
}

function isSecondaryObjectiveId(id: ObjectiveId): id is G4SecondaryObjectiveId {
  return id === 'BARRACKS' || id === 'WORKSHOP' || id === 'GRANARY';
}

function numericTraceDetail(value: string | number | boolean | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function roundMetric(value: number): number {
  return Number(value.toFixed(4));
}

function secondaryConfiguredModifier(
  objectiveId: G4SecondaryObjectiveId,
  timing: Readonly<G4TimingProfile>,
): number {
  if (objectiveId === 'BARRACKS') return timing.secondaryModifiers.reinforcementCpCostDelta;
  if (objectiveId === 'WORKSHOP') return timing.secondaryModifiers.cpRegenMultiplier;
  return timing.secondaryModifiers.reinforcementCooldownMultiplier;
}

function applyTuningOverride(
  base: Readonly<G4TimingProfile>,
  override: Readonly<G4PlayabilityTuningOverride> | undefined,
): Readonly<G4TimingProfile> {
  if (!override) return base;
  const combatDamageMultiplier = override.combatDamageMultiplier ?? base.combatDamageMultiplier;
  const baseReinforcementCooldownSeconds = override.baseReinforcementCooldownSeconds
    ?? base.baseReinforcementCooldownSeconds;
  const secondaryModifiers = {
    ...base.secondaryModifiers,
    ...override.secondaryModifiers,
  };
  if (!Number.isFinite(combatDamageMultiplier) || combatDamageMultiplier <= 0) {
    throw new RangeError('G4 combat damage multiplier override must be finite and greater than zero.');
  }
  if (!Number.isFinite(baseReinforcementCooldownSeconds) || baseReinforcementCooldownSeconds <= 0) {
    throw new RangeError('G4 base reinforcement cooldown override must be finite and greater than zero.');
  }
  if (!Number.isFinite(secondaryModifiers.reinforcementCpCostDelta)
    || secondaryModifiers.reinforcementCpCostDelta < 0
    || !Number.isFinite(secondaryModifiers.cpRegenMultiplier)
    || secondaryModifiers.cpRegenMultiplier <= 0
    || !Number.isFinite(secondaryModifiers.reinforcementCooldownMultiplier)
    || secondaryModifiers.reinforcementCooldownMultiplier <= 0) {
    throw new RangeError('G4 secondary modifier overrides must be finite and within valid positive ranges.');
  }
  return deepFreeze({
    ...base,
    combatDamageMultiplier,
    baseReinforcementCooldownSeconds,
    secondaryModifiers,
  });
}

