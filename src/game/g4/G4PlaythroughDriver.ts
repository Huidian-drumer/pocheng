import type { ActorBoundCommandPort } from '../g1/ControlSimulation';
import { findGroundPath, isGroundPointWalkable } from '../g1/groundNavigation';
import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import type { CommandResult, GameplayCommand, Point, SquadState } from '../g1/types';
import { FRONTIER_VILLAGE_MAP } from '../g2/FrontierVillageMap';
import type { MapGameplayDefinition, ObjectiveId } from '../g2/types';
import type { G3FormalHalfConfig } from '../g3/G3DefenseConfig';
import { G3_ATTACKER_ROSTER } from '../g3/G3DefenseFixture';
import { G4HalfRuntime } from './G4HalfRuntime';
import type {
  G4FullTrace,
  G4HalfResult,
  G4PlayabilityTuningOverride,
  G4PlaythroughRoute,
  G4SecondaryEffectTelemetryByObjective,
  G4TimingProfileId,
} from './types';

export type G4EvidenceMilestone =
  | 'PREPARATION'
  | 'FIRST_CONTACT'
  | 'SECONDARY_FIGHT'
  | 'AI_RESERVE_RESPONSE'
  | 'COMMAND_FINAL_FIGHT'
  | 'HALF_RESULT';

export interface G4PlaythroughSummary {
  route: G4PlaythroughRoute;
  primaryRally: string;
  secondaryRally: string;
  combatDuration: number;
  reason: G4HalfResult['reason'];
  finalScore: number;
  secondaryCaptureOrder: readonly ObjectiveId[];
  commandCaptureStartedAt: number | null;
  attackerLosses: number;
  defenderLosses: number;
  reinforcementCount: number;
  aiReserveResponses: number;
  usedRetreat: boolean;
  usedHold: boolean;
  acceptedPlayerCommands: number;
  rejectedPlayerCommands: number;
  filteredPlayerCommands: number;
  filteredCommandReasons: Readonly<Record<G4DriverCommandFilterReason, number>>;
  secondaryEffects: G4SecondaryEffectTelemetryByObjective;
  firstCombatDamageAt: number | null;
}

export type G4DriverCommandFilterReason =
  | 'PHASE_NOT_COMBAT'
  | 'SQUAD_UNAVAILABLE'
  | 'REDUNDANT_STATE'
  | 'TARGET_NOT_VISIBLE_OR_LEGAL'
  | 'POSITION_NOT_LEGAL'
  | 'POSITION_NOT_REACHABLE'
  | 'RETREAT_NOT_LEGAL';

export interface G4PlaythroughDriverOptions {
  route: G4PlaythroughRoute;
  config: G3FormalHalfConfig;
  timingProfile?: G4TimingProfileId;
  tuningOverride?: Readonly<G4PlayabilityTuningOverride>;
  mapDefinition?: Readonly<MapGameplayDefinition>;
}

const COMMAND_INTERVAL_TICKS = 10;

/**
 * Deterministic QA commander. It never writes Simulation state and only uses
 * the same BLUE observation and actor-bound command port as a human player.
 */
export class G4PlaythroughDriver {
  private runtime: G4HalfRuntime;
  private port: ActorBoundCommandPort;
  private readonly mapDefinition: Readonly<MapGameplayDefinition>;
  private commandSequence = 0;
  private driverTicks = 0;
  private started = false;
  private feintRetreatIssued = false;
  private acceptedPlayerCommands = 0;
  private rejectedPlayerCommands = 0;
  private filteredPlayerCommands = 0;
  private filteredCommandReasons = createFilterReasonCounts();
  private readonly formationTargetCache = new Map<string, Point>();
  private firstCombatDamageAt: number | null = null;

  public constructor(private readonly options: G4PlaythroughDriverOptions) {
    this.mapDefinition = options.mapDefinition ?? FRONTIER_VILLAGE_MAP;
    this.runtime = this.createRuntime();
    this.port = this.runtime.createPlayerCommandPort();
    this.deployRoster();
  }

  public reset(): void {
    this.runtime = this.createRuntime();
    this.port = this.runtime.createPlayerCommandPort();
    this.commandSequence = 0;
    this.driverTicks = 0;
    this.started = false;
    this.feintRetreatIssued = false;
    this.acceptedPlayerCommands = 0;
    this.rejectedPlayerCommands = 0;
    this.filteredPlayerCommands = 0;
    this.filteredCommandReasons = createFilterReasonCounts();
    this.firstCombatDamageAt = null;
    this.deployRoster();
  }

  public startCombat(): void {
    if (this.started) return;
    this.runtime.startEarly();
    this.started = true;
    for (const entry of G3_ATTACKER_ROSTER) {
      this.issue({ kind: 'SELECT', squadId: entry.squadId });
    }
    this.flushResults();
  }

  public step(ticks = 1): void {
    if (!this.started) this.startCombat();
    const safeTicks = Math.max(0, Math.min(20_000, Math.trunc(ticks)));
    for (let index = 0; index < safeTicks && this.runtime.getPhase() !== 'RESULT'; index += 1) {
      if (this.driverTicks % COMMAND_INTERVAL_TICKS === 0) this.commandPlayerSquads();
      this.runtime.step();
      this.driverTicks += 1;
      this.observeFirstCombatDamage();
      this.flushResults();
    }
  }

  public runToCompletion(): G4PlaythroughSummary {
    this.startCombat();
    const maxTicks = Math.ceil(this.runtime.getSnapshot().timing.combatSeconds / 0.05) + 10;
    this.step(maxTicks);
    const snapshot = this.runtime.getSnapshot();
    if (!snapshot.result) throw new Error(`${this.options.route} did not reach a Half Result.`);
    return this.summary();
  }

  public runUntil(milestone: G4EvidenceMilestone): boolean {
    if (milestone === 'PREPARATION') return true;
    this.startCombat();
    const maxTicks = Math.ceil(this.runtime.getSnapshot().timing.combatSeconds / 0.05) + 10;
    for (let index = 0; index < maxTicks && !this.hasReached(milestone); index += 1) this.step(1);
    return this.hasReached(milestone);
  }

  public hasReached(milestone: G4EvidenceMilestone): boolean {
    const snapshot = this.runtime.getSnapshot();
    const trace = this.runtime.getFullTrace();
    if (milestone === 'PREPARATION') return snapshot.phase === 'PREPARATION';
    if (milestone === 'FIRST_CONTACT') {
      return snapshot.runtime.control.squads.some((squad) => squad.faction === 'BLUE' && squad.alive)
        && this.runtime.getAIDebugView().threats.some((threat) =>
          threat.breakdown.visibleEnemyCount > 0 && threat.breakdown.total > 0);
    }
    if (milestone === 'SECONDARY_FIGHT') {
      return snapshot.runtime.objectives.some((objective) => objective.kind === 'SECONDARY'
        && (objective.contested || objective.captureProgress > 0 || objective.owner === 'BLUE'));
    }
    if (milestone === 'AI_RESERVE_RESPONSE') {
      return trace.g4Events.some((event) => event.kind === 'AI_RESERVE_RESPONSE');
    }
    if (milestone === 'COMMAND_FINAL_FIGHT') {
      const requiredSecondary = this.requiredSecondaryBeforeCommand();
      if (requiredSecondary) {
        const secondary = snapshot.runtime.objectives.find((objective) => objective.id === requiredSecondary);
        if (secondary?.owner !== 'BLUE') return false;
      }
      const command = snapshot.runtime.objectives.find((objective) => objective.id === 'COMMAND');
      const definition = this.mapDefinition.objectives.COMMAND;
      return snapshot.metrics.commandCaptureStartedAt !== null
        || Boolean(command && snapshot.runtime.control.squads.some((squad) => squad.faction === 'BLUE'
          && squad.alive && distance(squad.position, definition.position) <= definition.radius + 90));
    }
    return snapshot.phase === 'RESULT';
  }

  private requiredSecondaryBeforeCommand(): ObjectiveId | null {
    if (this.options.route === 'BARRACKS_FIRST') return 'BARRACKS';
    if (this.options.route === 'WORKSHOP_FIRST') return 'WORKSHOP';
    if (this.options.route === 'GRANARY_FIRST') return 'GRANARY';
    if (this.options.route === 'FEINT_SWITCH') return this.secondarySideObjective();
    return null;
  }

  public getRuntime(): G4HalfRuntime {
    return this.runtime;
  }

  public getFullTrace(): Readonly<G4FullTrace> {
    return this.runtime.getFullTrace();
  }

  /** Read-only QA diagnostics for proving stale/illegal commands are filtered before enqueue. */
  public preflightCommand(command: GameplayCommand): G4DriverCommandFilterReason | null {
    return this.commandFilterReason(command);
  }

  public summary(): G4PlaythroughSummary {
    const snapshot = this.runtime.getSnapshot();
    const result = snapshot.result;
    if (!result) throw new Error('Playthrough summary is only available after Half Result.');
    return Object.freeze({
      route: this.options.route,
      primaryRally: snapshot.metrics.primaryRally,
      secondaryRally: snapshot.metrics.secondaryRally,
      combatDuration: result.elapsedCombatTime,
      reason: result.reason,
      finalScore: result.attackerScore,
      secondaryCaptureOrder: [...snapshot.metrics.secondaryCaptureOrder],
      commandCaptureStartedAt: snapshot.metrics.commandCaptureStartedAt,
      attackerLosses: result.attackerLosses,
      defenderLosses: result.defenderLosses,
      reinforcementCount: result.reinforcementCount,
      aiReserveResponses: result.aiReserveResponses,
      usedRetreat: snapshot.metrics.usedRetreat,
      usedHold: snapshot.metrics.usedHold,
      acceptedPlayerCommands: this.acceptedPlayerCommands,
      rejectedPlayerCommands: this.rejectedPlayerCommands,
      filteredPlayerCommands: this.filteredPlayerCommands,
      filteredCommandReasons: Object.freeze({ ...this.filteredCommandReasons }),
      secondaryEffects: cloneSecondaryEffects(result.secondaryEffects),
      firstCombatDamageAt: this.firstCombatDamageAt,
    });
  }

  private createRuntime(): G4HalfRuntime {
    return new G4HalfRuntime({
      config: this.options.config,
      timingProfile: this.options.timingProfile ?? 'DEV_FAST_MATCH',
      playthroughRoute: this.options.route,
      tuningOverride: this.options.tuningOverride,
      mapDefinition: this.mapDefinition,
    });
  }

  private observeFirstCombatDamage(): void {
    if (this.firstCombatDamageAt !== null) return;
    const snapshot = this.runtime.getSnapshot();
    if (snapshot.runtime.control.squads.some((squad) => squad.hp < squad.maxHp)) {
      this.firstCombatDamageAt = snapshot.combatElapsed;
    }
  }

  private deployRoster(): void {
    for (const entry of G3_ATTACKER_ROSTER) {
      const firstObjective = this.options.route === 'BARRACKS_FIRST' ? 'BARRACKS'
        : this.options.route === 'WORKSHOP_FIRST' ? 'WORKSHOP'
          : this.options.route === 'GRANARY_FIRST' ? 'GRANARY'
            : null;
      const rallyId = firstObjective
        ? this.closestActiveRally(firstObjective)
        : entry.deployment === 'PRIMARY'
          ? this.options.config.primaryRally
          : this.options.config.secondaryRally;
      const result = this.runtime.deploySquad(entry.squadId, rallyId);
      if (!result.accepted) throw new Error(`Failed to deploy ${entry.squadId}: ${result.reasonCode}`);
    }
  }

  private closestActiveRally(objectiveId: ObjectiveId) {
    const objective = this.mapDefinition.objectives[objectiveId];
    return [this.options.config.primaryRally, this.options.config.secondaryRally]
      .sort((left, right) => distance(
        this.mapDefinition.rallies[left].deploymentZone.center,
        objective.position,
      ) - distance(
        this.mapDefinition.rallies[right].deploymentZone.center,
        objective.position,
      ))[0]!;
  }

  private commandPlayerSquads(): void {
    const snapshot = this.runtime.getSnapshot();
    if (snapshot.phase !== 'COMBAT') return;
    const blue = snapshot.runtime.control.squads.filter((squad) => squad.faction === 'BLUE' && squad.alive);
    if (blue.length === 0) return;
    if (this.options.route === 'FEINT_SWITCH') {
      this.commandFeintSwitch(blue);
      return;
    }
    const targetObjective = this.currentObjective(this.objectiveSequence());
    this.commandTowardObjective(blue, targetObjective);
  }

  private commandFeintSwitch(blue: readonly Readonly<SquadState>[]): void {
    const elapsed = this.runtime.getSnapshot().combatElapsed;
    const primarySquads = blue.filter((squad) => this.deploymentFor(squad.squadId) === this.options.config.primaryRally);
    if (elapsed < 7) {
      this.commandTowardObjective(primarySquads, this.primarySideObjective());
      for (const squad of blue.filter((candidate) => !primarySquads.includes(candidate))) {
        if (squad.order !== 'HOLDING') this.issue({ kind: 'HOLD', squadId: squad.squadId });
      }
      return;
    }
    if (!this.feintRetreatIssued) {
      for (const squad of primarySquads) this.issue({ kind: 'RETREAT', squadId: squad.squadId });
      this.feintRetreatIssued = true;
      return;
    }
    if (elapsed < 10) return;
    const sequence: ObjectiveId[] = [this.secondarySideObjective(), 'COMMAND'];
    this.commandTowardObjective(blue, this.currentObjective(sequence));
  }

  private commandTowardObjective(
    squads: readonly Readonly<SquadState>[],
    objectiveId: ObjectiveId,
  ): void {
    const snapshot = this.runtime.getSnapshot();
    const objective = snapshot.runtime.objectives.find((candidate) => candidate.id === objectiveId);
    const definition = this.mapDefinition.objectives[objectiveId];
    if (!objective) return;
    const visibleEnemies = this.runtime.getPlayerObservation().squads
      .filter((squad) => squad.visibility === 'VISIBLE_ENEMY' && squad.alive && squad.faction === 'RED');
    const relevantEnemies = visibleEnemies.filter((enemy) =>
      distance(enemy.position, definition.position) <= definition.radius + (objectiveId === 'COMMAND' ? 230 : 105));
    const focus = [...relevantEnemies].sort((left, right) => left.hp - right.hp
      || distance(left.position, definition.position) - distance(right.position, definition.position))[0];

    squads.forEach((squad, index) => {
      if (focus) {
        if (squad.target?.squadId !== focus.squadId || squad.order !== 'ATTACKING') {
          this.issue({ kind: 'ATTACK', squadId: squad.squadId, targetSquadId: focus.squadId });
        }
        return;
      }
      const slot = this.legalFormationPoint(squad, objectiveId, definition, index, squads.length);
      if (!slot) return;
      const arrived = distance(squad.position, slot) <= 12;
      if (arrived) {
        if (squad.order !== 'HOLDING') this.issue({ kind: 'HOLD', squadId: squad.squadId });
      } else if (squad.order !== 'MOVING' || distance(squad.path.at(-1) ?? squad.position, slot) > 10) {
        this.issue({ kind: 'MOVE', squadId: squad.squadId, target: slot });
      }
    });
  }

  private objectiveSequence(): ObjectiveId[] {
    if (this.options.route === 'BARRACKS_FIRST') return ['BARRACKS', 'COMMAND'];
    if (this.options.route === 'WORKSHOP_FIRST') return ['WORKSHOP', 'COMMAND'];
    if (this.options.route === 'GRANARY_FIRST') return ['GRANARY', 'COMMAND'];
    return ['COMMAND'];
  }

  private currentObjective(sequence: readonly ObjectiveId[]): ObjectiveId {
    const snapshot = this.runtime.getSnapshot();
    for (const id of sequence) {
      if (id === 'COMMAND') return id;
      const objective = snapshot.runtime.objectives.find((candidate) => candidate.id === id);
      if (objective?.owner !== 'BLUE') return id;
    }
    return 'COMMAND';
  }

  private primarySideObjective(): ObjectiveId {
    switch (this.options.config.primaryRally) {
      case 'NORTH_RALLY': return 'BARRACKS';
      case 'EAST_RALLY': return 'WORKSHOP';
      case 'SOUTH_RALLY': return 'GRANARY';
      case 'WEST_RALLY': return 'GRANARY';
    }
  }

  private secondarySideObjective(): ObjectiveId {
    switch (this.options.config.secondaryRally) {
      case 'NORTH_RALLY': return 'BARRACKS';
      case 'EAST_RALLY': return 'WORKSHOP';
      case 'SOUTH_RALLY': return 'GRANARY';
      case 'WEST_RALLY': return 'GRANARY';
    }
  }

  private deploymentFor(squadId: string): string | null {
    return this.runtime.getSnapshot().deployments.find((entry) => entry.squadId === squadId)?.rallyId ?? null;
  }

  private legalFormationPoint(
    squad: Readonly<SquadState>,
    objectiveId: ObjectiveId,
    objective: Readonly<{ position: Point; radius: number }>,
    index: number,
    count: number,
  ): Point | null {
    const cacheKey = `${objectiveId}:${squad.role}:${index}:${count}`;
    const clearance = G1_ROLE_DEFINITIONS[squad.role].radius;
    const cached = this.formationTargetCache.get(cacheKey);
    if (cached && findGroundPath(
      this.mapDefinition.groundNavigation,
      squad.position,
      cached,
      clearance,
    ).length > 0) return { ...cached };
    this.formationTargetCache.delete(cacheKey);

    for (const candidate of formationPointCandidates(objective, index, count)) {
      if (!isGroundPointWalkable(this.mapDefinition.groundNavigation, candidate, clearance)) continue;
      if (findGroundPath(
        this.mapDefinition.groundNavigation,
        squad.position,
        candidate,
        clearance,
      ).length === 0) continue;
      this.formationTargetCache.set(cacheKey, { ...candidate });
      return candidate;
    }
    return null;
  }

  private issue(command: GameplayCommand): boolean {
    const filterReason = this.commandFilterReason(command);
    if (filterReason) {
      this.filteredPlayerCommands += 1;
      this.filteredCommandReasons[filterReason] += 1;
      return false;
    }
    this.commandSequence += 1;
    const id = `g4-player:${this.options.route.toLowerCase()}:${this.commandSequence}`;
    const immediate = this.port.issue(id, command, this.port.getCurrentTick());
    if (immediate) this.countResult(immediate);
    return true;
  }

  /**
   * QA-only preflight. The authoritative GameplayCommand boundary still owns
   * rejection; this merely avoids knowingly enqueueing stale or illegal work.
   */
  private commandFilterReason(command: GameplayCommand): G4DriverCommandFilterReason | null {
    const snapshot = this.runtime.getSnapshot();
    if (snapshot.phase !== 'COMBAT') return 'PHASE_NOT_COMBAT';
    const squad = snapshot.runtime.control.squads.find((candidate) => candidate.squadId === command.squadId);
    if (!squad || squad.faction !== 'BLUE' || !squad.alive || squad.order === 'DEAD') {
      return 'SQUAD_UNAVAILABLE';
    }

    if (command.kind === 'SELECT') return null;
    if (command.kind === 'HOLD') return squad.order === 'HOLDING' ? 'REDUNDANT_STATE' : null;
    if (command.kind === 'MOVE') {
      if (squad.order === 'MOVING' && distance(squad.path.at(-1) ?? squad.position, command.target) <= 10) {
        return 'REDUNDANT_STATE';
      }
      if (!isFinitePoint(command.target)
        || !isGroundPointWalkable(
          this.mapDefinition.groundNavigation,
          command.target,
          G1_ROLE_DEFINITIONS[squad.role].radius,
        )) return 'POSITION_NOT_LEGAL';
      return findGroundPath(
        this.mapDefinition.groundNavigation,
        squad.position,
        command.target,
        G1_ROLE_DEFINITIONS[squad.role].radius,
      ).length > 0 ? null : 'POSITION_NOT_REACHABLE';
    }
    if (command.kind === 'ATTACK') {
      if (squad.order === 'ATTACKING' && squad.target?.squadId === command.targetSquadId) {
        return 'REDUNDANT_STATE';
      }
      const target = this.runtime.getPlayerObservation().squads.find((candidate) =>
        candidate.squadId === command.targetSquadId
        && candidate.visibility === 'VISIBLE_ENEMY'
        && candidate.faction === 'RED'
        && candidate.alive
        && candidate.order !== 'DEAD');
      if (!target) return 'TARGET_NOT_VISIBLE_OR_LEGAL';
      const sourceDefinition = G1_ROLE_DEFINITIONS[squad.role];
      const targetDefinition = G1_ROLE_DEFINITIONS[target.role];
      if (distance(squad.position, target.position) <= sourceDefinition.attackRange + targetDefinition.radius) {
        return null;
      }
      return findGroundPath(
        this.mapDefinition.groundNavigation,
        squad.position,
        target.position,
        sourceDefinition.radius,
      ).length > 0 ? null : 'TARGET_NOT_VISIBLE_OR_LEGAL';
    }

    if (squad.order === 'RETREATING') return 'REDUNDANT_STATE';
    const clearance = G1_ROLE_DEFINITIONS[squad.role].radius;
    if (!isGroundPointWalkable(this.mapDefinition.groundNavigation, squad.rally, clearance)) {
      return 'RETREAT_NOT_LEGAL';
    }
    return findGroundPath(
      this.mapDefinition.groundNavigation,
      squad.position,
      squad.rally,
      clearance,
    ).length > 0 ? null : 'RETREAT_NOT_LEGAL';
  }

  private flushResults(): void {
    for (const result of this.runtime.drainCommandResults()) this.countResult(result);
  }

  private countResult(result: Readonly<CommandResult>): void {
    if (result.accepted) this.acceptedPlayerCommands += 1;
    else this.rejectedPlayerCommands += 1;
  }
}

function formationPoint(
  objective: Readonly<{ position: Point; radius: number }>,
  index: number,
  count: number,
): Point {
  const ring = Math.min(30, Math.max(12, objective.radius * 0.38));
  const angle = (Math.PI * 2 * index) / Math.max(1, count);
  return {
    x: objective.position.x + Math.cos(angle) * ring,
    y: objective.position.y + Math.sin(angle) * ring,
  };
}

function formationPointCandidates(
  objective: Readonly<{ position: Point; radius: number }>,
  index: number,
  count: number,
): Point[] {
  const baseAngle = (Math.PI * 2 * index) / Math.max(1, count);
  const baseRing = Math.min(30, Math.max(12, objective.radius * 0.38));
  const rings = [baseRing, objective.radius * 0.22, objective.radius * 0.55, objective.radius * 0.72];
  const angleOffsets = [0, Math.PI / 12, -Math.PI / 12, Math.PI / 6, -Math.PI / 6, Math.PI / 3, -Math.PI / 3, Math.PI];
  const candidates: Point[] = [formationPoint(objective, index, count)];
  for (const ring of rings) {
    for (const offset of angleOffsets) {
      candidates.push({
        x: objective.position.x + Math.cos(baseAngle + offset) * ring,
        y: objective.position.y + Math.sin(baseAngle + offset) * ring,
      });
    }
  }
  candidates.push({ ...objective.position });
  return candidates;
}

function createFilterReasonCounts(): Record<G4DriverCommandFilterReason, number> {
  return {
    PHASE_NOT_COMBAT: 0,
    SQUAD_UNAVAILABLE: 0,
    REDUNDANT_STATE: 0,
    TARGET_NOT_VISIBLE_OR_LEGAL: 0,
    POSITION_NOT_LEGAL: 0,
    POSITION_NOT_REACHABLE: 0,
    RETREAT_NOT_LEGAL: 0,
  };
}

function isFinitePoint(point: Readonly<Point>): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

function cloneSecondaryEffects(
  effects: G4SecondaryEffectTelemetryByObjective,
): G4SecondaryEffectTelemetryByObjective {
  return {
    BARRACKS: { ...effects.BARRACKS, observedReinforcementIntervals: [...effects.BARRACKS.observedReinforcementIntervals] },
    WORKSHOP: { ...effects.WORKSHOP, observedReinforcementIntervals: [...effects.WORKSHOP.observedReinforcementIntervals] },
    GRANARY: { ...effects.GRANARY, observedReinforcementIntervals: [...effects.GRANARY.observedReinforcementIntervals] },
  };
}

function distance(left: Readonly<Point>, right: Readonly<Point>): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

