import type { ActorBoundCommandPort } from '../g1/ControlSimulation';
import type { GroundNavigationMap } from '../g1/groundNavigation';
import type {
  CommandResult,
  ControlFaction,
  GameplayRole,
  Point,
  VillageControlState,
} from '../g1/types';
import type { ObjectiveId, ObjectiveObservationView, RallyId } from '../g2/types';
import {
  G42InteractionController,
  type G42GroupCommandResult,
  type G42RosterEntry,
} from './G42InteractionController';
import type { G4HalfPhase } from './types';

export type DeploymentBattleInteractionMode = 'NONE' | 'DEPLOY' | 'RALLY_TARGET' | 'RALLY_PENDING';

export type DeploymentBattleActionReason =
  | 'OK'
  | 'NOT_COMBAT'
  | 'ROLE_EXHAUSTED'
  | 'NO_ROLE_SELECTED'
  | 'INACTIVE_RALLY'
  | 'NO_DEPLOYED_SQUADS'
  | 'RALLY_ALREADY_USED'
  | 'RALLY_PENDING'
  | 'OBJECTIVE_NOT_PUBLIC'
  | 'OBJECTIVE_ALREADY_CONTROLLED'
  | 'COMMAND_REJECTED';

/**
 * Deliberately structural: G4HalfRuntime can implement this without the UI or
 * this controller depending on its concrete class.
 */
export interface DeploymentBattleRuntimePort {
  getPhase(): G4HalfPhase;
  getSnapshot(): Readonly<{
    runtime: Readonly<{
      control: Readonly<VillageControlState>;
    }>;
  }>;
  getPlayerObservation(): Readonly<ObjectiveObservationView>;
  createPlayerCommandPort(): ActorBoundCommandPort;
  drainCommandResults(): CommandResult[];
  deployCombatSquad(
    commandId: string,
    squadId: string,
    rallyId: RallyId,
    position: Point,
  ): Readonly<DeploymentBattleDeployAuthorityResult>;
}

export interface DeploymentBattleDeployAuthorityResult {
  accepted: boolean;
  reasonCode: string;
  commandId?: string;
  squadId?: string;
  rallyId?: RallyId;
}

export interface DeploymentBattleRosterEntry {
  squadId: string;
  role: GameplayRole;
}

export interface DeploymentBattleRoleState {
  role: GameplayRole;
  initial: number;
  remaining: number;
  deployedAlive: number;
  dead: number;
}

export interface DeploymentBattleSquadTask {
  squadId: string;
  objectiveId: ObjectiveId;
}

export interface DeploymentBattleState {
  mode: DeploymentBattleInteractionMode;
  selectedRole: GameplayRole | null;
  activeRallies: readonly RallyId[];
  roles: readonly DeploymentBattleRoleState[];
  reserveCount: number;
  deployedAliveCount: number;
  deadCount: number;
  totalCount: number;
  rallyRemaining: 0 | 1;
  squadTasks: readonly DeploymentBattleSquadTask[];
  lastReason: DeploymentBattleActionReason;
}

export interface DeploymentBattleActionResult {
  accepted: boolean;
  reason: DeploymentBattleActionReason;
}

export interface DeploymentBattleDeployResult extends DeploymentBattleActionResult {
  commandId: string | null;
  squadId: string | null;
  rallyId: RallyId;
  targetObjectiveId: ObjectiveId | null;
  authorityReasonCode: string | null;
}

export interface DeploymentBattleRallyResult extends DeploymentBattleActionResult {
  objectiveId: ObjectiveId | null;
  acceptedSquadCount: number;
  pendingSquadCount: number;
}

export interface DeploymentBattleControllerOptions {
  runtime: DeploymentBattleRuntimePort;
  navigationMap: Readonly<GroundNavigationMap>;
  roster: readonly DeploymentBattleRosterEntry[];
  activeRallies: readonly [RallyId, RallyId];
  initialObjectiveByRally?: Readonly<Record<RallyId, ObjectiveId>>;
  playerFaction?: ControlFaction;
}

interface PendingRallyAttempt {
  objectiveId: ObjectiveId;
  operationIds: Set<string>;
  affectedSquadIds: Set<string>;
  acceptedSquadIds: Set<string>;
  previousTargets: Map<string, ObjectiveId>;
}

export const DEPLOYMENT_DEFAULT_OBJECTIVE_BY_RALLY: Readonly<Record<RallyId, ObjectiveId>> = Object.freeze({
  NORTH_RALLY: 'BARRACKS',
  EAST_RALLY: 'WORKSHOP',
  SOUTH_RALLY: 'GRANARY',
  WEST_RALLY: 'GRANARY',
});

const ROLE_ORDER: readonly GameplayRole[] = Object.freeze(['infantry', 'spearman', 'archer', 'shield']);

/**
 * Input-mode and autonomous-objective authority for the deployment prototype.
 *
 * It does not step or mutate Simulation. Deployment is admitted by the runtime,
 * while movement/engagement uses exactly one G42 Objective Intent controller.
 */
export class DeploymentBattleController {
  private readonly runtime: DeploymentBattleRuntimePort;
  private readonly roster: readonly DeploymentBattleRosterEntry[];
  private readonly activeRallies: readonly [RallyId, RallyId];
  private readonly playerFaction: ControlFaction;
  private readonly initialObjectiveByRally: Readonly<Record<RallyId, ObjectiveId>>;
  private readonly objectiveController: G42InteractionController;
  private readonly deployedSquadIds = new Set<string>();
  private readonly targetBySquadId = new Map<string, ObjectiveId>();
  private readonly attemptedCommandRetarget = new Set<string>();
  private interactionMode: DeploymentBattleInteractionMode = 'NONE';
  private selectedRole: GameplayRole | null = null;
  private deploymentSequence = 0;
  private rallyRemaining: 0 | 1 = 1;
  private pendingRally: PendingRallyAttempt | null = null;
  private lastReason: DeploymentBattleActionReason = 'OK';

  public constructor(options: Readonly<DeploymentBattleControllerOptions>) {
    this.runtime = options.runtime;
    this.roster = options.roster.map((entry) => ({ ...entry }));
    this.activeRallies = [...options.activeRallies] as [RallyId, RallyId];
    this.playerFaction = options.playerFaction ?? 'BLUE';
    this.initialObjectiveByRally = Object.freeze({
      ...(options.initialObjectiveByRally ?? DEPLOYMENT_DEFAULT_OBJECTIVE_BY_RALLY),
    });
    if (new Set(this.roster.map((entry) => entry.squadId)).size !== this.roster.length) {
      throw new RangeError('Deployment battle roster squad ids must be unique.');
    }
    if (this.activeRallies[0] === this.activeRallies[1]) {
      throw new RangeError('Deployment battle requires two distinct active rally zones.');
    }
    const interactionRoster: readonly G42RosterEntry[] = this.roster.map((entry) => ({
      ...entry,
      defaultGroup: 'PRIMARY',
    }));
    this.objectiveController = new G42InteractionController({
      commandPort: this.runtime.createPlayerCommandPort(),
      getControlSnapshot: () => this.runtime.getSnapshot().runtime.control,
      getObservation: () => this.runtime.getPlayerObservation(),
      navigationMap: options.navigationMap,
      roster: interactionRoster,
      playerFaction: this.playerFaction,
      enforceBattleGroups: false,
    });
  }

  public getState(): Readonly<DeploymentBattleState> {
    const control = this.runtime.getSnapshot().runtime.control;
    const squadById = new Map(control.squads.map((squad) => [squad.squadId, squad]));
    const roleStates = ROLE_ORDER.map((role): DeploymentBattleRoleState => {
      const ids = this.roster.filter((entry) => entry.role === role).map((entry) => entry.squadId);
      const deployed = ids.filter((id) => this.deployedSquadIds.has(id));
      const deployedAlive = deployed.filter((id) => squadById.get(id)?.alive).length;
      const dead = deployed.length - deployedAlive;
      return {
        role,
        initial: ids.length,
        remaining: ids.length - deployed.length,
        deployedAlive,
        dead,
      };
    });
    const reserveCount = roleStates.reduce((sum, state) => sum + state.remaining, 0);
    const deployedAliveCount = roleStates.reduce((sum, state) => sum + state.deployedAlive, 0);
    const deadCount = roleStates.reduce((sum, state) => sum + state.dead, 0);
    return deepFreeze({
      mode: this.interactionMode,
      selectedRole: this.selectedRole,
      activeRallies: [...this.activeRallies],
      roles: roleStates,
      reserveCount,
      deployedAliveCount,
      deadCount,
      totalCount: this.roster.length,
      rallyRemaining: this.rallyRemaining,
      squadTasks: [...this.targetBySquadId].map(([squadId, objectiveId]) => ({ squadId, objectiveId })),
      lastReason: this.lastReason,
    });
  }

  /** Selects a role; selecting it again is the deployment-mode cancel gesture. */
  public selectDeploymentRole(role: GameplayRole): Readonly<DeploymentBattleActionResult> {
    if (this.runtime.getPhase() !== 'COMBAT') return this.reject('NOT_COMBAT');
    if (this.pendingRally) return this.reject('RALLY_PENDING');
    if (this.remainingForRole(role) <= 0) {
      this.cancelInteraction();
      return this.reject('ROLE_EXHAUSTED');
    }
    if (this.interactionMode === 'DEPLOY' && this.selectedRole === role) {
      this.cancelInteraction();
      return this.accept();
    }
    this.selectedRole = role;
    this.interactionMode = 'DEPLOY';
    return this.accept();
  }

  public beginRallySelection(): Readonly<DeploymentBattleActionResult> {
    if (this.runtime.getPhase() !== 'COMBAT') return this.reject('NOT_COMBAT');
    if (this.pendingRally) return this.reject('RALLY_PENDING');
    if (this.rallyRemaining === 0) return this.reject('RALLY_ALREADY_USED');
    if (this.livingDeployedSquadIds().length === 0) return this.reject('NO_DEPLOYED_SQUADS');
    this.selectedRole = null;
    this.interactionMode = 'RALLY_TARGET';
    return this.accept();
  }

  public cancelInteraction(): Readonly<DeploymentBattleActionResult> {
    if (this.pendingRally) return this.reject('RALLY_PENDING');
    this.selectedRole = null;
    this.interactionMode = 'NONE';
    return this.accept();
  }

  public deploySelectedAt(
    rallyId: RallyId,
    position: Readonly<Point>,
    explicitCommandId?: string,
  ): Readonly<DeploymentBattleDeployResult> {
    if (this.runtime.getPhase() !== 'COMBAT') {
      return this.deployRejection('NOT_COMBAT', rallyId);
    }
    if (this.interactionMode !== 'DEPLOY' || !this.selectedRole) {
      return this.deployRejection('NO_ROLE_SELECTED', rallyId);
    }
    if (!this.activeRallies.includes(rallyId)) {
      return this.deployRejection('INACTIVE_RALLY', rallyId);
    }
    const squad = this.roster.find((entry) =>
      entry.role === this.selectedRole && !this.deployedSquadIds.has(entry.squadId));
    if (!squad) {
      this.cancelInteraction();
      return this.deployRejection('ROLE_EXHAUSTED', rallyId);
    }
    const commandId = explicitCommandId ?? this.nextDeploymentCommandId(squad.squadId);
    const authority = this.runtime.deployCombatSquad(commandId, squad.squadId, rallyId, { ...position });
    if (!authority.accepted) {
      this.lastReason = 'COMMAND_REJECTED';
      return deepFreeze({
        accepted: false,
        reason: 'COMMAND_REJECTED',
        commandId,
        squadId: squad.squadId,
        rallyId,
        targetObjectiveId: null,
        authorityReasonCode: authority.reasonCode,
      });
    }

    this.deployedSquadIds.add(squad.squadId);
    const objectiveId = this.previewObjectiveForRally(rallyId);
    this.assignObjective(squad.squadId, objectiveId);
    if (this.remainingForRole(squad.role) <= 0) {
      this.selectedRole = null;
      this.interactionMode = 'NONE';
    }
    this.lastReason = 'OK';
    return deepFreeze({
      accepted: true,
      reason: 'OK',
      commandId,
      squadId: squad.squadId,
      rallyId,
      targetObjectiveId: objectiveId,
      authorityReasonCode: authority.reasonCode,
    });
  }

  public previewObjectiveForRally(rallyId: RallyId): ObjectiveId {
    const initial = this.initialObjectiveByRally[rallyId];
    const publicObjective = this.runtime.getPlayerObservation().objectives
      .find((objective) => objective.id === initial);
    return publicObjective?.owner === this.playerFaction ? 'COMMAND' : initial;
  }

  public chooseRallyTarget(objectiveId: ObjectiveId): Readonly<DeploymentBattleRallyResult> {
    if (this.runtime.getPhase() !== 'COMBAT') return this.rallyRejection('NOT_COMBAT', objectiveId);
    if (this.pendingRally) return this.rallyRejection('RALLY_PENDING', objectiveId);
    if (this.interactionMode !== 'RALLY_TARGET') {
      return this.rallyRejection(this.rallyRemaining === 0 ? 'RALLY_ALREADY_USED' : 'COMMAND_REJECTED', objectiveId);
    }
    const objective = this.runtime.getPlayerObservation().objectives
      .find((candidate) => candidate.id === objectiveId);
    if (!objective) return this.rallyRejection('OBJECTIVE_NOT_PUBLIC', objectiveId);
    if (objective.owner === this.playerFaction) {
      return this.rallyRejection('OBJECTIVE_ALREADY_CONTROLLED', objectiveId);
    }
    const living = this.livingDeployedSquadIds();
    if (living.length === 0) return this.rallyRejection('NO_DEPLOYED_SQUADS', objectiveId);

    const attempt: PendingRallyAttempt = {
      objectiveId,
      operationIds: new Set(),
      affectedSquadIds: new Set(living),
      acceptedSquadIds: new Set(),
      previousTargets: new Map(living.flatMap((squadId) => {
        const previous = this.targetBySquadId.get(squadId);
        return previous ? [[squadId, previous] as const] : [];
      })),
    };
    let pendingSquadCount = 0;
    for (const squadId of living) {
      if (!this.objectiveController.selectSquad(squadId)) continue;
      const result = this.objectiveController.issueContextualOrder({ kind: 'OBJECTIVE', objectiveId });
      if (!result) continue;
      if (result.acceptedCount > 0) attempt.acceptedSquadIds.add(squadId);
      if (result.pendingCount > 0) {
        attempt.operationIds.add(result.operationId);
        pendingSquadCount += result.pendingCount;
      }
    }
    this.pendingRally = attempt;
    if (attempt.acceptedSquadIds.size > 0) this.consumeRallyAttempt();
    if (pendingSquadCount === 0) this.finishRallyAttemptIfResolved();
    else this.interactionMode = this.rallyRemaining === 0 ? 'NONE' : 'RALLY_PENDING';
    const acceptedSquadCount = attempt.acceptedSquadIds.size;
    const accepted = acceptedSquadCount > 0;
    this.lastReason = accepted || pendingSquadCount > 0 ? 'OK' : 'COMMAND_REJECTED';
    return deepFreeze({
      accepted,
      reason: this.lastReason,
      objectiveId,
      acceptedSquadCount,
      pendingSquadCount,
    });
  }

  /**
   * Call after each Simulation step. This is the sole place that resolves the
   * controller's command queue and advances its persistent objective intents.
   */
  public update(results: readonly Readonly<CommandResult>[] = this.runtime.drainCommandResults()): void {
    const resolved = this.objectiveController.consumeResults(results);
    this.resolvePendingRally(resolved);
    this.objectiveController.updateObjectiveOrders();
    // Retarget after the regular intent pass. The newly queued Command move is
    // then observed on the next Simulation step instead of being duplicated in
    // the same controller update.
    this.retargetCapturedSecondaries();
  }

  private resolvePendingRally(results: readonly Readonly<G42GroupCommandResult>[]): void {
    const attempt = this.pendingRally;
    if (!attempt) return;
    for (const result of results) {
      if (!attempt.operationIds.has(result.operationId)) continue;
      for (const entry of result.perSquadResults) {
        if (entry.status === 'ACCEPTED') attempt.acceptedSquadIds.add(entry.squadId);
      }
      if (result.pendingCount === 0) attempt.operationIds.delete(result.operationId);
    }
    // Apply newly accepted per-squad targets even when an earlier squad already
    // consumed the one shared Rally use in a prior Simulation result batch.
    if (attempt.acceptedSquadIds.size > 0) this.consumeRallyAttempt();
    this.finishRallyAttemptIfResolved();
  }

  private consumeRallyAttempt(): void {
    const attempt = this.pendingRally;
    if (!attempt || attempt.acceptedSquadIds.size === 0) return;
    this.rallyRemaining = 0;
    this.interactionMode = 'NONE';
    this.selectedRole = null;
    for (const squadId of attempt.acceptedSquadIds) {
      this.targetBySquadId.set(squadId, attempt.objectiveId);
      this.attemptedCommandRetarget.delete(squadId);
    }
  }

  private finishRallyAttemptIfResolved(): void {
    const attempt = this.pendingRally;
    if (!attempt || attempt.operationIds.size > 0) return;
    const rejectedSquads = [...attempt.affectedSquadIds]
      .filter((squadId) => !attempt.acceptedSquadIds.has(squadId));
    for (const squadId of rejectedSquads) {
      const previous = attempt.previousTargets.get(squadId);
      if (previous) this.assignObjective(squadId, previous);
    }
    if (attempt.acceptedSquadIds.size === 0) {
      this.interactionMode = 'RALLY_TARGET';
      this.lastReason = 'COMMAND_REJECTED';
    } else {
      this.lastReason = 'OK';
    }
    this.pendingRally = null;
  }

  private retargetCapturedSecondaries(): void {
    const observation = this.runtime.getPlayerObservation();
    for (const [squadId, objectiveId] of [...this.targetBySquadId]) {
      if (objectiveId === 'COMMAND' || this.attemptedCommandRetarget.has(squadId)) continue;
      const objective = observation.objectives.find((candidate) => candidate.id === objectiveId);
      if (objective?.owner !== this.playerFaction) continue;
      this.attemptedCommandRetarget.add(squadId);
      this.assignObjective(squadId, 'COMMAND');
    }
  }

  private assignObjective(squadId: string, objectiveId: ObjectiveId): boolean {
    if (!this.objectiveController.selectSquad(squadId)) return false;
    const result = this.objectiveController.issueContextualOrder({ kind: 'OBJECTIVE', objectiveId });
    if (!result || (result.pendingCount === 0 && result.acceptedCount === 0)) return false;
    this.targetBySquadId.set(squadId, objectiveId);
    return true;
  }

  private livingDeployedSquadIds(): string[] {
    const control = this.runtime.getSnapshot().runtime.control;
    return control.squads
      .filter((squad) => squad.faction === this.playerFaction
        && squad.alive
        && this.deployedSquadIds.has(squad.squadId))
      .map((squad) => squad.squadId);
  }

  private remainingForRole(role: GameplayRole): number {
    return this.roster.filter((entry) => entry.role === role
      && !this.deployedSquadIds.has(entry.squadId)).length;
  }

  private nextDeploymentCommandId(squadId: string): string {
    this.deploymentSequence += 1;
    return `deployment-ui:${this.deploymentSequence}:${squadId}`;
  }

  private accept(): Readonly<DeploymentBattleActionResult> {
    this.lastReason = 'OK';
    return Object.freeze({ accepted: true, reason: 'OK' as const });
  }

  private reject(reason: DeploymentBattleActionReason): Readonly<DeploymentBattleActionResult> {
    this.lastReason = reason;
    return Object.freeze({ accepted: false, reason });
  }

  private deployRejection(reason: DeploymentBattleActionReason, rallyId: RallyId): Readonly<DeploymentBattleDeployResult> {
    this.lastReason = reason;
    return Object.freeze({
      accepted: false,
      reason,
      commandId: null,
      squadId: null,
      rallyId,
      targetObjectiveId: null,
      authorityReasonCode: null,
    });
  }

  private rallyRejection(reason: DeploymentBattleActionReason, objectiveId: ObjectiveId): Readonly<DeploymentBattleRallyResult> {
    this.lastReason = reason;
    return Object.freeze({
      accepted: false,
      reason,
      objectiveId,
      acceptedSquadCount: 0,
      pendingSquadCount: 0,
    });
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
