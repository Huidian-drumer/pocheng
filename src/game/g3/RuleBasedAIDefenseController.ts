import type { GameplayCommand, Point } from '../g1/types';
import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import { FRONTIER_VILLAGE_MAP, pointDistance } from '../g2/FrontierVillageMap';
import type { MapGameplayDefinition, ObjectiveId, RallyId } from '../g2/types';
import {
  G3_AI_DEFENSE_TUNING,
  G3_OBJECTIVE_PRIORITY,
  G3_REINFORCEMENT_RULES,
} from './G3DefenseConfig';
import { assessObjectiveThreats } from './DefenseThreatModel';
import type { DefenseTrace } from './DefenseTrace';
import type {
  ActorBoundG3CommandPort,
  AIDefenseDecision,
  AIDecisionPriority,
  AIOwnSquadView,
  AIVisibleEnemySquadView,
  DefenseAIObservationView,
  DefenseAIResourceView,
  DefenseAssignment,
  DefenseAssignmentKind,
  G3CommandResult,
  G3DebugView,
  ObjectiveThreatAssessment,
} from './types';

const DIRECTOR_INTERVAL_TICKS = Math.round(
  G3_AI_DEFENSE_TUNING.directorIntervalSeconds / G3_AI_DEFENSE_TUNING.fixedStepSeconds,
);
const MIN_COMMITMENT_TICKS = Math.round(
  G3_AI_DEFENSE_TUNING.minimumCommitmentSeconds / G3_AI_DEFENSE_TUNING.fixedStepSeconds,
);
const MAX_PURSUIT_TICKS = Math.round(
  G3_AI_DEFENSE_TUNING.pursuitMaximumSeconds / G3_AI_DEFENSE_TUNING.fixedStepSeconds,
);

/** Observation-only deterministic AI. Every state change is issued through its bound command port. */
export class RuleBasedAIDefenseController {
  private readonly assignments = new Map<string, DefenseAssignment>();
  private threats: readonly ObjectiveThreatAssessment[] = [];
  private lastDecision: AIDefenseDecision | null = null;
  private nextDirectorTick = 0;
  private commandSequence = 0;

  public constructor(
    private readonly reserveAnchor: Readonly<Point>,
    private readonly activeRallies: readonly RallyId[],
    private readonly port: ActorBoundG3CommandPort,
    private readonly trace: DefenseTrace,
    private readonly mapDefinition: Readonly<MapGameplayDefinition> = FRONTIER_VILLAGE_MAP,
  ) {
    if (port.faction !== 'RED') throw new RangeError('G3 AI Defense port must be actor-bound to RED.');
  }

  public beforeFixedStep(
    observation: Readonly<DefenseAIObservationView>,
    resources: Readonly<DefenseAIResourceView>,
  ): void {
    this.guardBoundedPursuit(observation);
    if (observation.tick < this.nextDirectorTick || observation.halfStatus !== 'ACTIVE') return;
    this.evaluate(observation, resources);
    this.nextDirectorTick = observation.tick + DIRECTOR_INTERVAL_TICKS;
  }

  public consumeCommandResults(results: readonly Readonly<G3CommandResult>[]): void {
    for (const result of results) {
      if (!result.commandId.startsWith('g3-ai-')) continue;
      this.trace.record(result.appliedTick, 'GAMEPLAY_COMMAND_RESULT', result.debugMessage, {
        accepted: result.accepted,
        reasonCode: result.reasonCode,
      }, { commandId: result.commandId, squadId: result.affectedEntityIds?.[0] });
    }
  }

  public getDebugView(
    tick: number,
    resources: Readonly<DefenseAIResourceView>,
  ): G3DebugView {
    return deepFreeze({
      tick,
      directorUpdateInSeconds: Math.max(0, this.nextDirectorTick - tick) * G3_AI_DEFENSE_TUNING.fixedStepSeconds,
      commandCritical: this.threats.some((threat) => threat.objectiveId === 'COMMAND' && threat.commandCritical),
      threats: this.threats.map((threat) => structuredClone(threat)),
      assignments: [...this.assignments.values()].map((assignment) => cloneAssignment(assignment)),
      resources: structuredClone(resources),
      lastDecision: this.lastDecision ? structuredClone(this.lastDecision) : null,
      recentTrace: this.trace.getRecent(),
    });
  }

  private evaluate(
    observation: Readonly<DefenseAIObservationView>,
    resources: Readonly<DefenseAIResourceView>,
  ): void {
    this.trace.record(observation.tick, 'OBSERVATION_EVALUATED', 'RED legal observation evaluated.', {
      visibleEnemyCount: observation.visibleEnemies.length,
      ownAliveCount: observation.ownSquads.filter((squad) => squad.alive).length,
      publicObjectiveCount: observation.objectives.length,
    });
    this.threats = assessObjectiveThreats(observation, this.mapDefinition);
    for (const threat of this.threats) {
      this.trace.record(observation.tick, 'THREAT_UPDATED', `${threat.objectiveId} threat ${threat.breakdown.total.toFixed(1)}.`, {
        total: threat.breakdown.total,
        visibleEnemyCount: threat.breakdown.visibleEnemyCount,
        captureProgress: threat.captureProgress,
        commandCritical: threat.commandCritical,
      }, { objectiveId: threat.objectiveId });
    }

    const commandThreat = this.threat('COMMAND');
    const commandObjective = observation.objectives.find((objective) => objective.id === 'COMMAND')!;
    const emergency = commandThreat.commandCritical
      && commandObjective.captureProgress >= G3_AI_DEFENSE_TUNING.commandEmergencyCaptureProgress;
    const targetThreat = this.chooseTargetThreat(observation, commandThreat);
    const priority = this.choosePriority(targetThreat, commandThreat);
    const reserveResponders = this.chooseReserveResponders(
      observation,
      targetThreat,
      commandThreat.commandCritical,
    );
    const assignments: DefenseAssignment[] = [];

    for (const own of observation.ownSquads.filter((squad) => squad.alive)) {
      const assignment = this.decideForSquad(
        own,
        observation,
        targetThreat,
        commandThreat,
        emergency,
        reserveResponders,
      );
      const applied = this.commitAssignment(own, assignment, observation, commandThreat.commandCritical);
      assignments.push(applied);
    }

    const requestedReinforcementRole = this.maybeRequestReinforcement(observation, resources);
    this.lastDecision = deepFreeze({
      tick: observation.tick,
      priority,
      objectiveId: targetThreat?.objectiveId ?? null,
      assignments: assignments.map((assignment) => cloneAssignment(assignment)),
      requestedReinforcementRole,
      explanation: this.decisionExplanation(priority, targetThreat, emergency),
    });
    this.trace.record(observation.tick, 'DECISION_MADE', this.lastDecision.explanation, {
      priority,
      commandCritical: commandThreat.commandCritical,
      emergency,
      assignmentCount: assignments.length,
      reinforcementRequested: requestedReinforcementRole !== null,
    }, { objectiveId: targetThreat?.objectiveId });
  }

  private decideForSquad(
    own: Readonly<AIOwnSquadView>,
    observation: Readonly<DefenseAIObservationView>,
    targetThreat: Readonly<ObjectiveThreatAssessment> | null,
    commandThreat: Readonly<ObjectiveThreatAssessment>,
    emergency: boolean,
    reserveResponders: ReadonlySet<string>,
  ): DefenseAssignment {
    const tick = observation.tick;
    const current = this.assignments.get(own.squadId);
    if (commandThreat.commandCritical && (own.centralReserve || own.homeObjectiveId === 'COMMAND')) {
      return this.assignment(
        own,
        emergency ? 'COMMAND_EMERGENCY' : 'RESPOND',
        'COMMAND',
        this.commandDefenseSlot(own.squadId),
        tick,
        null,
        emergency ? 'Command capture crossed the emergency threshold.' : 'Command is under legal observed pressure.',
      );
    }

    if (emergency && !own.centralReserve && own.homeObjectiveId !== 'COMMAND'
      && own.squadId === this.closestEmergencyGarrison(observation)) {
      return this.assignment(
        own,
        'COMMAND_EMERGENCY',
        'COMMAND',
        this.commandDefenseSlot(own.squadId),
        tick,
        null,
        'One closest Secondary garrison was released for Command emergency defense.',
      );
    }

    const homeObjective = observation.objectives.find((objective) => objective.id === own.homeObjectiveId)!;
    if (!own.centralReserve && own.homeObjectiveId !== 'COMMAND' && homeObjective.owner === 'BLUE') {
      const safeToRecapture = !commandThreat.commandCritical
        && this.threat(own.homeObjectiveId).breakdown.visibleEnemyCount <= 1;
      return this.assignment(
        own,
        safeToRecapture ? 'RECAPTURE' : 'FALLBACK',
        safeToRecapture ? own.homeObjectiveId : 'COMMAND',
        safeToRecapture ? homeObjective.position : this.reserveAnchor,
        tick,
        null,
        safeToRecapture ? 'Lost Secondary is reachable with reduced visible pressure.' : 'Lost Secondary is unsafe; garrison falls back.',
      );
    }

    if (own.centralReserve && reserveResponders.has(own.squadId)
      && targetThreat && targetThreat.breakdown.total > 0) {
      const enemy = this.nearestEnemyToObjective(observation, targetThreat.objectiveId);
      if (enemy
        && !this.isInsideActiveRallyProtection(enemy.position)
        && !this.isNearOrInsideActiveRallyProtection(
          own.position,
          G1_ROLE_DEFINITIONS[own.role].moveSpeed * G3_AI_DEFENSE_TUNING.fixedStepSeconds,
        )) {
        return this.assignment(
          own,
          'BOUNDED_PURSUIT',
          targetThreat.objectiveId,
          enemy.position,
          tick,
          enemy.squadId,
          `Central reserve responds to ${targetThreat.objectiveId} visible threat.`,
          current?.pursuitStartedTick ?? tick,
        );
      }
      return this.assignment(
        own,
        'RESPOND',
        targetThreat.objectiveId,
        this.responseAnchor(targetThreat.objectiveId),
        tick,
        null,
        `Central reserve responds to public ${targetThreat.objectiveId} pressure.`,
      );
    }

    const homeThreat = this.threat(own.homeObjectiveId);
    const homeEnemy = homeThreat.breakdown.total > 0
      ? this.nearestEnemyToObjective(observation, own.homeObjectiveId)
      : null;
    if (homeEnemy
      && !this.isInsideActiveRallyProtection(homeEnemy.position)
      && !this.isNearOrInsideActiveRallyProtection(
        own.position,
        G1_ROLE_DEFINITIONS[own.role].moveSpeed * G3_AI_DEFENSE_TUNING.fixedStepSeconds,
      )) {
      return this.assignment(
        own,
        'BOUNDED_PURSUIT',
        own.homeObjectiveId,
        homeEnemy.position,
        tick,
        homeEnemy.squadId,
        `${own.homeObjectiveId} garrison engages a legally visible enemy.`,
        current?.targetSquadId === homeEnemy.squadId ? current.pursuitStartedTick ?? tick : tick,
      );
    }
    return this.assignment(
      own,
      own.centralReserve ? 'RESERVE' : 'GARRISON',
      own.centralReserve ? null : own.homeObjectiveId,
      own.defenseAnchor,
      tick,
      null,
      own.centralReserve ? 'Central reserve remains outside the Command capture center.' : 'Objective garrison holds its defense anchor.',
    );
  }

  private commitAssignment(
    own: Readonly<AIOwnSquadView>,
    proposed: DefenseAssignment,
    observation: Readonly<DefenseAIObservationView>,
    commandOverride: boolean,
  ): DefenseAssignment {
    const current = this.assignments.get(own.squadId);
    if (current && observation.tick < current.committedUntilTick && !commandOverride
      && proposed.kind !== 'RETURN_HOME') return current;
    const unchanged = current
      && current.kind === proposed.kind
      && current.targetObjectiveId === proposed.targetObjectiveId
      && current.targetSquadId === proposed.targetSquadId
      && pointDistance(current.targetPosition, proposed.targetPosition) < 2;
    const committed = unchanged ? current : proposed;
    this.assignments.set(own.squadId, committed);
    if (!unchanged) this.issueAssignmentCommand(own, committed, observation);
    return committed;
  }

  private issueAssignmentCommand(
    own: Readonly<AIOwnSquadView>,
    assignment: Readonly<DefenseAssignment>,
    observation: Readonly<DefenseAIObservationView>,
  ): void {
    let command: GameplayCommand;
    if (assignment.kind === 'BOUNDED_PURSUIT' && assignment.targetSquadId) {
      command = { kind: 'ATTACK', squadId: own.squadId, targetSquadId: assignment.targetSquadId };
    } else if (pointDistance(own.position, assignment.targetPosition) > 8) {
      command = { kind: 'MOVE', squadId: own.squadId, target: { ...assignment.targetPosition } };
    } else {
      command = { kind: 'HOLD', squadId: own.squadId };
    }
    this.issue(command, observation.tick, assignment.reason, assignment.targetObjectiveId ?? undefined);
  }

  private guardBoundedPursuit(observation: Readonly<DefenseAIObservationView>): void {
    for (const [squadId, assignment] of this.assignments) {
      if (assignment.kind !== 'BOUNDED_PURSUIT') continue;
      const own = observation.ownSquads.find((squad) => squad.squadId === squadId && squad.alive);
      if (!own) continue;
      const visibleTarget = assignment.targetSquadId
        ? observation.visibleEnemies.find((enemy) => enemy.squadId === assignment.targetSquadId)
        : undefined;
      const elapsed = observation.tick - (assignment.pursuitStartedTick ?? assignment.assignedTick);
      const distanceFromHome = pointDistance(own.position, own.defenseAnchor);
      let reason: string | null = null;
      if ((visibleTarget && this.isInsideActiveRallyProtection(visibleTarget.position))
        || this.isInsideActiveRallyProtection(assignment.targetPosition)
        || this.isNearOrInsideActiveRallyProtection(
          own.position,
          G1_ROLE_DEFINITIONS[own.role].moveSpeed * G3_AI_DEFENSE_TUNING.fixedStepSeconds,
        )) reason = 'RALLY_PROTECTED_ZONE';
      else if (distanceFromHome >= G3_AI_DEFENSE_TUNING.pursuitMaximumDistance) reason = 'DISTANCE_LIMIT';
      else if (elapsed >= MAX_PURSUIT_TICKS) reason = 'TIME_LIMIT';

      if (!reason && assignment.targetSquadId && !visibleTarget) {
        const lastKnownMove: DefenseAssignment = {
          ...assignment,
          targetSquadId: null,
          reason: 'Attack target lost visibility; moving only to the legal last-known point.',
        };
        this.assignments.set(squadId, lastKnownMove);
        this.issue({ kind: 'MOVE', squadId, target: { ...assignment.targetPosition } }, observation.tick, lastKnownMove.reason, own.homeObjectiveId);
        this.trace.record(observation.tick, 'PURSUIT_ENDED', lastKnownMove.reason, {
          reason: 'LOST_VISIBILITY',
          elapsedTicks: elapsed,
          distanceFromHome,
        }, { squadId, objectiveId: own.homeObjectiveId });
        continue;
      }
      if (!reason) continue;

      const returning = this.assignment(
        own,
        'RETURN_HOME',
        own.centralReserve ? null : own.homeObjectiveId,
        own.defenseAnchor,
        observation.tick,
        null,
        `Pursuit ended: ${reason}.`,
      );
      this.assignments.set(squadId, returning);
      this.issue({ kind: 'MOVE', squadId, target: { ...own.defenseAnchor } }, observation.tick, returning.reason, own.homeObjectiveId);
      this.trace.record(observation.tick, 'PURSUIT_ENDED', returning.reason, {
        reason,
        elapsedTicks: elapsed,
        distanceFromHome,
      }, { squadId, objectiveId: own.homeObjectiveId });
    }
  }

  private maybeRequestReinforcement(
    observation: Readonly<DefenseAIObservationView>,
    resources: Readonly<DefenseAIResourceView>,
  ) {
    const alive = observation.ownSquads.filter((squad) => squad.alive).length;
    if (alive >= G3_REINFORCEMENT_RULES.fieldSquadThreshold
      || resources.reinforcementCooldownRemainingSeconds > 0
      || !resources.supplyAreaSafe) return null;
    const role = (['infantry', 'spearman', 'archer', 'shield'] as const)
      .find((candidate) => resources.reinforcementPool[candidate] > 0);
    if (!role) return null;
    const minimumCost = G3_REINFORCEMENT_RULES.baseCost;
    if (resources.commandPoints + Number.EPSILON < minimumCost) return null;
    this.issue({ kind: 'REQUEST_REINFORCEMENT', role }, observation.tick, `Field strength ${alive} is below ${G3_REINFORCEMENT_RULES.fieldSquadThreshold}.`);
    return role;
  }

  private issue(
    command: Parameters<ActorBoundG3CommandPort['issue']>[1],
    tick: number,
    reason: string,
    objectiveId?: ObjectiveId,
  ): void {
    this.commandSequence += 1;
    const commandId = `g3-ai-${this.commandSequence}`;
    const immediate = this.port.issue(commandId, command, tick);
    const squadId = 'squadId' in command ? command.squadId : undefined;
    this.trace.record(tick, 'GAMEPLAY_COMMAND_ISSUED', reason, {
      commandKind: command.kind,
      immediateResult: immediate !== null,
    }, { commandId, squadId, objectiveId });
    if (immediate) this.consumeCommandResults([immediate]);
  }

  private chooseTargetThreat(
    observation: Readonly<DefenseAIObservationView>,
    command: Readonly<ObjectiveThreatAssessment>,
  ): Readonly<ObjectiveThreatAssessment> | null {
    if (command.commandCritical) return command;
    const candidates = this.threats
      .filter((threat) => threat.objectiveId !== 'COMMAND' && threat.breakdown.total > 0)
      .sort((left, right) => {
        const leftObjective = observation.objectives.find((objective) => objective.id === left.objectiveId)!;
        const rightObjective = observation.objectives.find((objective) => objective.id === right.objectiveId)!;
        const captureDelta = Number(rightObjective.status === 'CAPTURING' || rightObjective.owner === 'BLUE')
          - Number(leftObjective.status === 'CAPTURING' || leftObjective.owner === 'BLUE');
        return captureDelta || right.breakdown.total - left.breakdown.total
          || G3_OBJECTIVE_PRIORITY.indexOf(left.objectiveId) - G3_OBJECTIVE_PRIORITY.indexOf(right.objectiveId);
      });
    return candidates[0] ?? null;
  }

  private choosePriority(
    target: Readonly<ObjectiveThreatAssessment> | null,
    command: Readonly<ObjectiveThreatAssessment>,
  ): AIDecisionPriority {
    if (command.commandCritical) return 'COMMAND_CRITICAL';
    if (!target) return 'IDLE';
    if (target.status === 'CAPTURING') return 'SECONDARY_CAPTURING';
    if (target.massAttackObserved) return 'OBSERVED_MASS_ATTACK';
    if (target.breakdown.visibleEnemyCount > 0 || target.breakdown.capturePressureScore > 0) return 'SECONDARY_STABLE';
    return 'BOUNDED_PURSUIT';
  }

  private threat(id: ObjectiveId): Readonly<ObjectiveThreatAssessment> {
    const threat = this.threats.find((candidate) => candidate.objectiveId === id);
    if (!threat) throw new Error(`Threat ${id} has not been evaluated.`);
    return threat;
  }

  private nearestEnemyToObjective(
    observation: Readonly<DefenseAIObservationView>,
    objectiveId: ObjectiveId,
  ): Readonly<AIVisibleEnemySquadView> | null {
    const position = this.mapDefinition.objectives[objectiveId].position;
    return [...observation.visibleEnemies].sort((left, right) => pointDistance(left.position, position)
      - pointDistance(right.position, position) || left.squadId.localeCompare(right.squadId))[0] ?? null;
  }

  private closestEmergencyGarrison(observation: Readonly<DefenseAIObservationView>): string | null {
    const command = this.mapDefinition.objectives.COMMAND.position;
    return observation.ownSquads
      .filter((squad) => squad.alive && !squad.centralReserve && squad.homeObjectiveId !== 'COMMAND')
      .sort((left, right) => pointDistance(left.position, command) - pointDistance(right.position, command)
        || left.squadId.localeCompare(right.squadId))[0]?.squadId ?? null;
  }

  private chooseReserveResponders(
    observation: Readonly<DefenseAIObservationView>,
    targetThreat: Readonly<ObjectiveThreatAssessment> | null,
    commandCritical: boolean,
  ): ReadonlySet<string> {
    const reserves = observation.ownSquads
      .filter((squad) => squad.alive && squad.centralReserve)
      .sort((left, right) => {
        if (!targetThreat) return left.squadId.localeCompare(right.squadId);
        const target = this.mapDefinition.objectives[targetThreat.objectiveId].position;
        return pointDistance(left.position, target) - pointDistance(right.position, target)
          || left.squadId.localeCompare(right.squadId);
      });
    if (commandCritical) return new Set(reserves.map((squad) => squad.squadId));
    const responderCount = Math.max(
      0,
      reserves.length - G3_AI_DEFENSE_TUNING.centralReserveMinimumSquads,
    );
    return new Set(reserves.slice(0, targetThreat ? responderCount : 0).map((squad) => squad.squadId));
  }

  private assignment(
    own: Readonly<AIOwnSquadView>,
    kind: DefenseAssignmentKind,
    objectiveId: ObjectiveId | null,
    targetPosition: Readonly<Point>,
    tick: number,
    targetSquadId: string | null,
    reason: string,
    pursuitStartedTick: number | null = null,
  ): DefenseAssignment {
    return {
      squadId: own.squadId,
      kind,
      postId: own.centralReserve ? 'CENTRAL_RESERVE' : own.homeObjectiveId,
      targetObjectiveId: objectiveId,
      targetSquadId,
      targetPosition: { ...targetPosition },
      assignedTick: tick,
      committedUntilTick: tick + MIN_COMMITMENT_TICKS,
      pursuitStartedTick,
      reason,
    };
  }

  private responseAnchor(objectiveId: ObjectiveId): Point {
    const objective = this.mapDefinition.objectives[objectiveId].position;
    const waypoint = this.activeRallies
      .flatMap((rallyId) => this.mapDefinition.rallies[rallyId].approachWaypoints)
      .map((point) => ({ point, distance: pointDistance(point, objective) }))
      .sort((left, right) => left.distance - right.distance
        || left.point.x - right.point.x || left.point.y - right.point.y)[0]?.point;
    return waypoint ? { ...waypoint } : { ...this.reserveAnchor };
  }

  private commandDefenseSlot(squadId: string): Point {
    const sign = stableHash(squadId) % 2 === 0 ? -1 : 1;
    const anchor = this.mapDefinition.defense.commandDefenseAnchor;
    return { x: anchor.x + sign * 38, y: anchor.y + (stableHash(squadId) % 3) * 24 - 24 };
  }

  private isInsideActiveRallyProtection(point: Readonly<Point>): boolean {
    return this.isNearOrInsideActiveRallyProtection(point, 0);
  }

  private isNearOrInsideActiveRallyProtection(point: Readonly<Point>, safetyMargin: number): boolean {
    return this.activeRallies.some((id) => {
      const zone = this.mapDefinition.rallies[id].protectedZone;
      return pointDistance(point, zone.center) <= zone.radius + safetyMargin;
    });
  }

  private decisionExplanation(
    priority: AIDecisionPriority,
    target: Readonly<ObjectiveThreatAssessment> | null,
    emergency: boolean,
  ): string {
    if (emergency) return 'Command capture is at or above 50%; emergency defense overrides normal commitment.';
    if (priority === 'IDLE') return 'No legal observed pressure; garrisons and central reserve hold their anchors.';
    return `${priority} directs bounded response toward ${target?.objectiveId ?? 'none'}.`;
  }
}

function stableHash(value: string): number {
  let hash = 0;
  for (const character of value) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return hash;
}

function cloneAssignment(assignment: Readonly<DefenseAssignment>): DefenseAssignment {
  return { ...assignment, targetPosition: { ...assignment.targetPosition } };
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
