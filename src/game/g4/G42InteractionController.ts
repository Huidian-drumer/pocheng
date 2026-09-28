import type { ActorBoundCommandPort } from '../g1/ControlSimulation';
import { findGroundPath, isGroundPointWalkable, type GroundNavigationMap } from '../g1/groundNavigation';
import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import type {
  CommandReasonCode,
  CommandResult,
  ControlFaction,
  GameplayCommand,
  GameplayRole,
  Point,
  SquadState,
  VillageControlState,
} from '../g1/types';
import type { ObjectiveId, ObjectiveObservationView, PublicObjectiveView } from '../g2/types';

export type G42BattleGroup = 'PRIMARY' | 'SECONDARY';
export type G42SelectionKind = 'NONE' | 'SQUAD' | 'GROUP';
export type G42SelectionPreset = 'NONE' | 'ALL' | 'PRIMARY' | 'SECONDARY';
export type G42ContextualOrderKind =
  | 'MOVE'
  | 'ATTACK'
  | 'OBJECTIVE_ATTACK'
  | 'OBJECTIVE_DEFEND'
  | 'HOLD'
  | 'RETREAT';

export interface G42RosterEntry {
  squadId: string;
  role: GameplayRole;
  defaultGroup: G42BattleGroup;
}

export interface G42InteractionState {
  selectionKind: G42SelectionKind;
  selectedSquadIds: readonly string[];
  activeSelectionPreset: G42SelectionPreset;
  groups: Readonly<Record<G42BattleGroup, readonly string[]>>;
}

export interface G42PerSquadCommandResult {
  squadId: string;
  commandId: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  accepted: boolean | null;
  queued: boolean;
  reasonCode: CommandReasonCode;
  target?: Point | string;
}

export interface G42GroupCommandResult {
  operationId: string;
  orderKind: G42ContextualOrderKind;
  acceptedCount: number;
  rejectedCount: number;
  /** Commands admitted to the fixed-step queue and awaiting final Simulation validation. */
  pendingCount: number;
  perSquadResults: readonly G42PerSquadCommandResult[];
}

export type G42ContextualTarget =
  | { kind: 'GROUND'; position: Point }
  | { kind: 'ENEMY_SQUAD'; squadId: string }
  | { kind: 'OBJECTIVE'; objectiveId: ObjectiveId };

export type G42PointerReleaseKind = 'UI' | 'CAMERA_DRAG' | 'WORLD_TAP';

export interface G42HitCandidates {
  uiConsumed: boolean;
  ownSquadId?: string | null;
  visibleEnemySquadId?: string | null;
  objectiveId?: ObjectiveId | null;
  ground?: Point | null;
}

export type G42ResolvedHit =
  | { kind: 'UI' }
  | { kind: 'OWN_SQUAD'; squadId: string }
  | { kind: 'ENEMY_SQUAD'; squadId: string }
  | { kind: 'OBJECTIVE'; objectiveId: ObjectiveId }
  | { kind: 'GROUND'; position: Point }
  | { kind: 'NONE' };

export interface G42InteractionControllerOptions {
  commandPort: ActorBoundCommandPort;
  getControlSnapshot: () => Readonly<VillageControlState>;
  getObservation: () => Readonly<ObjectiveObservationView>;
  navigationMap: Readonly<GroundNavigationMap>;
  roster: readonly G42RosterEntry[];
  playerFaction?: ControlFaction;
  /**
   * The RTS interaction keeps both preparation battle groups populated. The
   * deployment prototype owns one undivided reserve instead, so it can opt out
   * without weakening the existing mode's default contract.
   */
  enforceBattleGroups?: boolean;
}

interface ObjectiveIntent {
  objectiveId: ObjectiveId;
  destination: Point;
  orderKind: 'OBJECTIVE_ATTACK' | 'OBJECTIVE_DEFEND';
}

interface PendingOperation {
  operationId: string;
  orderKind: G42ContextualOrderKind;
  perSquadResults: G42PerSquadCommandResult[];
}

const GROUP_SPREAD_DISTANCE = 30;
const OBJECTIVE_SPREAD_FACTOR = 0.46;
const OBJECTIVE_ENGAGE_DISTANCE = 96;
const DESTINATION_EPSILON = 3;
const CAMERA_DRAG_THRESHOLD_PX = 8;

/** Mobile-friendly presentation hit target. It never changes Simulation collision radii. */
export const G42_SELECTION_HIT_PROXY_PX = 48;

/**
 * Engine-independent Interaction V2 authority. It owns selection presets and
 * translates contextual input into existing per-squad G1 GameplayCommands.
 * It never mutates Simulation state directly and never merges squads.
 */
export class G42InteractionController {
  private readonly commandPort: ActorBoundCommandPort;
  private readonly getControlSnapshot: () => Readonly<VillageControlState>;
  private readonly getObservation: () => Readonly<ObjectiveObservationView>;
  private readonly navigationMap: Readonly<GroundNavigationMap>;
  private readonly playerFaction: ControlFaction;
  private readonly roster: readonly G42RosterEntry[];
  private readonly enforceBattleGroups: boolean;
  private readonly groupBySquadId = new Map<string, G42BattleGroup>();
  private readonly objectiveIntents = new Map<string, ObjectiveIntent>();
  private readonly pendingOperations = new Map<string, PendingOperation>();
  private readonly operationIdByCommandId = new Map<string, string>();
  private selectionKind: G42SelectionKind = 'NONE';
  private activeSelectionPreset: G42SelectionPreset = 'NONE';
  private selectedSquadIds: string[] = [];
  private commandSequence = 0;
  private operationSequence = 0;

  public constructor(options: Readonly<G42InteractionControllerOptions>) {
    this.commandPort = options.commandPort;
    this.getControlSnapshot = options.getControlSnapshot;
    this.getObservation = options.getObservation;
    this.navigationMap = options.navigationMap;
    this.playerFaction = options.playerFaction ?? options.commandPort.faction;
    if (this.playerFaction !== options.commandPort.faction) {
      throw new RangeError('Interaction player faction must match the actor-bound command port faction.');
    }
    this.enforceBattleGroups = options.enforceBattleGroups ?? true;
    this.roster = options.roster.map((entry) => ({ ...entry }));
    for (const entry of this.roster) this.groupBySquadId.set(entry.squadId, entry.defaultGroup);
    if (this.enforceBattleGroups) this.assertBothGroupsActive();
  }

  public getInteractionState(): Readonly<G42InteractionState> {
    this.refreshSelection();
    return deepFreeze({
      selectionKind: this.selectionKind,
      selectedSquadIds: [...this.selectedSquadIds],
      activeSelectionPreset: this.activeSelectionPreset,
      groups: {
        PRIMARY: this.groupSquadIds('PRIMARY'),
        SECONDARY: this.groupSquadIds('SECONDARY'),
      },
    });
  }

  public getGroupForSquad(squadId: string): G42BattleGroup | null {
    return this.groupBySquadId.get(squadId) ?? null;
  }

  /** Preparation-only caller responsibility: updates the selection preset model, not Simulation. */
  public moveSquadToGroup(squadId: string, destination: G42BattleGroup): boolean {
    const current = this.groupBySquadId.get(squadId);
    if (!current || current === destination) return current === destination;
    if (this.enforceBattleGroups && this.groupSquadIds(current).length <= 1) return false;
    this.groupBySquadId.set(squadId, destination);
    if (this.activeSelectionPreset !== 'NONE') this.selectPreset(this.activeSelectionPreset);
    return true;
  }

  public selectPreset(preset: Exclude<G42SelectionPreset, 'NONE'>): readonly string[] {
    const alive = this.alivePlayerSquads();
    const selected = preset === 'ALL'
      ? alive
      : alive.filter((squad) => this.groupBySquadId.get(squad.squadId) === preset);
    this.selectedSquadIds = selected.map((squad) => squad.squadId);
    this.selectionKind = this.selectedSquadIds.length > 0 ? 'GROUP' : 'NONE';
    this.activeSelectionPreset = this.selectedSquadIds.length > 0 ? preset : 'NONE';
    return Object.freeze([...this.selectedSquadIds]);
  }

  public selectSquad(squadId: string): boolean {
    const squad = this.getControlSnapshot().squads.find((candidate) => candidate.squadId === squadId);
    if (!squad?.alive || squad.faction !== this.playerFaction) return false;
    this.selectedSquadIds = [squadId];
    this.selectionKind = 'SQUAD';
    this.activeSelectionPreset = 'NONE';
    return true;
  }

  public clearSelection(): void {
    this.selectedSquadIds = [];
    this.selectionKind = 'NONE';
    this.activeSelectionPreset = 'NONE';
  }

  public issueContextualOrder(target: Readonly<G42ContextualTarget>): Readonly<G42GroupCommandResult> | null {
    this.refreshSelection();
    if (this.selectedSquadIds.length === 0) return null;
    if (target.kind === 'GROUND') {
      this.clearObjectiveIntents(this.selectedSquadIds);
      return this.issueMoveSpread(target.position, 'MOVE');
    }
    if (target.kind === 'ENEMY_SQUAD') {
      this.clearObjectiveIntents(this.selectedSquadIds);
      return this.issueAttack(target.squadId);
    }
    return this.issueObjectiveOrder(target.objectiveId);
  }

  public issueHold(): Readonly<G42GroupCommandResult> | null {
    this.refreshSelection();
    if (this.selectedSquadIds.length === 0) return null;
    this.clearObjectiveIntents(this.selectedSquadIds);
    return this.dispatch('HOLD', this.selectedSquadIds.map((squadId) => ({ kind: 'HOLD', squadId })));
  }

  public issueRetreat(): Readonly<G42GroupCommandResult> | null {
    this.refreshSelection();
    if (this.selectedSquadIds.length === 0) return null;
    this.clearObjectiveIntents(this.selectedSquadIds);
    return this.dispatch('RETREAT', this.selectedSquadIds.map((squadId) => ({ kind: 'RETREAT', squadId })));
  }

  /** Resolves queued fan-out entries from the authoritative fixed-step Simulation results. */
  public consumeResults(results: readonly Readonly<CommandResult>[]): readonly Readonly<G42GroupCommandResult>[] {
    const touchedOperationIds = new Set<string>();
    for (const result of results) {
      const operationId = this.operationIdByCommandId.get(result.commandId);
      if (!operationId) continue;
      const operation = this.pendingOperations.get(operationId);
      const entry = operation?.perSquadResults.find((candidate) => candidate.commandId === result.commandId);
      if (!operation || !entry || entry.status !== 'PENDING') continue;
      entry.status = result.accepted ? 'ACCEPTED' : 'REJECTED';
      entry.accepted = result.accepted;
      entry.queued = false;
      entry.reasonCode = result.reasonCode;
      this.operationIdByCommandId.delete(result.commandId);
      touchedOperationIds.add(operationId);
    }
    const snapshots: G42GroupCommandResult[] = [];
    for (const operationId of touchedOperationIds) {
      const operation = this.pendingOperations.get(operationId);
      if (!operation) continue;
      snapshots.push(this.snapshotOperation(operation));
      if (operation.perSquadResults.every((entry) => entry.status !== 'PENDING')) {
        this.pendingOperations.delete(operationId);
      }
    }
    return Object.freeze(snapshots);
  }

  /**
   * Keeps an Objective Order meaningful without adding a new Simulation
   * command: visible blockers are engaged, then the squad resumes its legal
   * spread destination and holds inside the capture/defense zone.
   */
  public updateObjectiveOrders(): readonly Readonly<G42GroupCommandResult>[] {
    const results: G42GroupCommandResult[] = [];
    const control = this.getControlSnapshot();
    const observation = this.getObservation();
    for (const [squadId, intent] of [...this.objectiveIntents]) {
      const squad = control.squads.find((candidate) => candidate.squadId === squadId);
      if (!squad?.alive || squad.faction !== this.playerFaction) {
        this.objectiveIntents.delete(squadId);
        continue;
      }
      const objective = observation.objectives.find((candidate) => candidate.id === intent.objectiveId);
      if (!objective) continue;
      intent.orderKind = objective.owner === this.playerFaction ? 'OBJECTIVE_DEFEND' : 'OBJECTIVE_ATTACK';
      const blocker = nearestObjectiveBlocker(squad, objective, observation.squads, this.playerFaction);
      if (blocker) {
        if (squad.order !== 'ATTACKING' || squad.target?.squadId !== blocker.squadId) {
          results.push(this.dispatch(intent.orderKind, [{
            kind: 'ATTACK',
            squadId,
            targetSquadId: blocker.squadId,
          }]));
        }
        // A legal blocker owns this tick. Do not immediately overwrite an
        // already-correct ATTACK with the objective MOVE/HOLD fallback.
        continue;
      }
      const inside = distance(squad.position, objective.position) <= Math.max(1, objective.radius - 4);
      if (inside) {
        if (squad.order !== 'HOLDING') {
          results.push(this.dispatch(intent.orderKind, [{ kind: 'HOLD', squadId }]));
        }
        continue;
      }
      const finalWaypoint = squad.path.at(-1);
      if (squad.order === 'MOVING' && finalWaypoint
        && distance(finalWaypoint, intent.destination) <= DESTINATION_EPSILON) continue;
      results.push(this.dispatch(intent.orderKind, [{
        kind: 'MOVE',
        squadId,
        target: { ...intent.destination },
      }]));
    }
    return Object.freeze(results.map((result) => deepFreeze(result)));
  }

  private issueMoveSpread(target: Point, orderKind: 'MOVE'): Readonly<G42GroupCommandResult> {
    const control = this.getControlSnapshot();
    const reserved: Point[] = [];
    const commands = this.selectedSquadIds.flatMap((squadId, index) => {
      const squad = control.squads.find((candidate) => candidate.squadId === squadId);
      if (!squad) return [];
      const spread = this.findLegalSpreadDestination(
        squad,
        target,
        index,
        this.selectedSquadIds.length,
        GROUP_SPREAD_DISTANCE,
        reserved,
      );
      if (spread) reserved.push(spread);
      return spread ? [{ kind: 'MOVE' as const, squadId, target: spread }] : [{ kind: 'MOVE' as const, squadId, target: invalidPoint() }];
    });
    return this.dispatch(orderKind, commands);
  }

  private issueAttack(targetSquadId: string): Readonly<G42GroupCommandResult> {
    const visibleTarget = this.getObservation().squads.find((candidate) =>
      candidate.squadId === targetSquadId && candidate.faction !== this.playerFaction && candidate.alive);
    const targetId = visibleTarget?.squadId ?? targetSquadId;
    return this.dispatch('ATTACK', this.selectedSquadIds.map((squadId) => ({
      kind: 'ATTACK',
      squadId,
      targetSquadId: targetId,
    })));
  }

  private issueObjectiveOrder(objectiveId: ObjectiveId): Readonly<G42GroupCommandResult> {
    const observation = this.getObservation();
    const objective = observation.objectives.find((candidate) => candidate.id === objectiveId);
    if (!objective) return this.rejectAll('OBJECTIVE_ATTACK', 'INVALID_TARGET');
    const orderKind: ObjectiveIntent['orderKind'] = objective.owner === this.playerFaction
      ? 'OBJECTIVE_DEFEND'
      : 'OBJECTIVE_ATTACK';
    const control = this.getControlSnapshot();
    const commands: GameplayCommand[] = [];
    const intents = new Map<string, ObjectiveIntent>();
    const reserved: Point[] = [];
    for (const [index, squadId] of this.selectedSquadIds.entries()) {
      const squad = control.squads.find((candidate) => candidate.squadId === squadId);
      if (!squad) {
        commands.push({ kind: 'MOVE', squadId, target: invalidPoint() });
        continue;
      }
      const spreadDistance = Math.max(16, objective.radius * OBJECTIVE_SPREAD_FACTOR);
      const destination = this.findLegalSpreadDestination(
        squad,
        objective.position,
        index,
        this.selectedSquadIds.length,
        spreadDistance,
        reserved,
      );
      if (!destination) {
        commands.push({ kind: 'MOVE', squadId, target: invalidPoint() });
        continue;
      }
      reserved.push(destination);
      intents.set(squadId, { objectiveId, destination: { ...destination }, orderKind });
      commands.push({ kind: 'MOVE', squadId, target: destination });
    }
    const result = this.dispatch(orderKind, commands);
    for (const entry of result.perSquadResults) {
      const intent = intents.get(entry.squadId);
      if (intent && entry.status !== 'REJECTED') this.objectiveIntents.set(entry.squadId, intent);
      else this.objectiveIntents.delete(entry.squadId);
    }
    return result;
  }

  private dispatch(
    orderKind: G42ContextualOrderKind,
    commands: readonly GameplayCommand[],
  ): G42GroupCommandResult {
    const operationId = this.nextOperationId(orderKind);
    const perSquadResults: G42PerSquadCommandResult[] = [];
    for (const command of commands) {
      const commandId = this.nextCommandId(command.squadId, orderKind);
      const result = this.preflight(command, commandId) ?? this.commandPort.issue(commandId, cloneCommand(command));
      if (result) {
        perSquadResults.push(toPerSquadResult(command, result));
      } else {
        perSquadResults.push({
          squadId: command.squadId,
          commandId,
          status: 'PENDING',
          accepted: null,
          queued: true,
          reasonCode: 'OK',
          target: commandTarget(command),
        });
      }
    }
    const operation: PendingOperation = { operationId, orderKind, perSquadResults };
    for (const result of perSquadResults) {
      if (result.status === 'PENDING') this.operationIdByCommandId.set(result.commandId, operationId);
    }
    if (perSquadResults.some((result) => result.status === 'PENDING')) {
      this.pendingOperations.set(operationId, operation);
    }
    return this.snapshotOperation(operation);
  }

  private preflight(command: GameplayCommand, commandId: string): CommandResult | null {
    const snapshot = this.getControlSnapshot();
    const squad = snapshot.squads.find((candidate) => candidate.squadId === command.squadId);
    if (!squad) return rejection(commandId, 'UNIT_NOT_FOUND');
    if (!squad.alive || squad.order === 'DEAD') return rejection(commandId, 'UNIT_DEAD');
    if (squad.faction !== this.playerFaction) return rejection(commandId, 'WRONG_FACTION');
    if (command.kind === 'MOVE') {
      if (!isFinitePoint(command.target)
        || !isGroundPointWalkable(this.navigationMap, command.target, G1_ROLE_DEFINITIONS[squad.role].radius)) {
        return rejection(commandId, 'INVALID_POSITION');
      }
      if (findGroundPath(this.navigationMap, squad.position, command.target, G1_ROLE_DEFINITIONS[squad.role].radius).length === 0) {
        return rejection(commandId, 'UNREACHABLE');
      }
    }
    if (command.kind === 'ATTACK') {
      const target = this.getObservation().squads.find((candidate) => candidate.squadId === command.targetSquadId);
      if (!target || !target.alive || target.faction === this.playerFaction) {
        return rejection(commandId, 'INVALID_TARGET');
      }
    }
    return null;
  }

  private findLegalSpreadDestination(
    squad: Readonly<SquadState>,
    center: Readonly<Point>,
    index: number,
    count: number,
    spreadDistance: number,
    reserved: readonly Point[] = [],
  ): Point | null {
    const radius = G1_ROLE_DEFINITIONS[squad.role].radius;
    const angle = count <= 1 ? 0 : (-Math.PI / 2) + ((Math.PI * 2 * index) / count);
    const candidates: Point[] = count <= 1 ? [{ ...center }] : [];
    for (const radiusFactor of [1, 0.72, 0.48]) {
      for (const angleOffset of [0, Math.PI / 7, -Math.PI / 7, Math.PI / 3, -Math.PI / 3]) {
        candidates.push(offset(center, angle + angleOffset, spreadDistance * radiusFactor));
      }
    }
    candidates.push({ ...center });
    for (const candidate of candidates) {
      if (reserved.some((point) => distance(point, candidate) < 12)) continue;
      if (!isGroundPointWalkable(this.navigationMap, candidate, radius)) continue;
      if (findGroundPath(this.navigationMap, squad.position, candidate, radius).length === 0) continue;
      return candidate;
    }
    return null;
  }

  private rejectAll(orderKind: G42ContextualOrderKind, reasonCode: CommandReasonCode): G42GroupCommandResult {
    const operationId = this.nextOperationId(orderKind);
    const perSquadResults = this.selectedSquadIds.map((squadId) => ({
      squadId,
      commandId: this.nextCommandId(squadId, orderKind),
      status: 'REJECTED' as const,
      accepted: false,
      queued: false,
      reasonCode,
    }));
    return deepFreeze({
      operationId,
      orderKind,
      acceptedCount: 0,
      rejectedCount: perSquadResults.length,
      pendingCount: 0,
      perSquadResults,
    });
  }

  private refreshSelection(): void {
    if (this.activeSelectionPreset !== 'NONE') {
      this.selectPreset(this.activeSelectionPreset);
      return;
    }
    const alive = new Set(this.alivePlayerSquads().map((squad) => squad.squadId));
    this.selectedSquadIds = this.selectedSquadIds.filter((squadId) => alive.has(squadId));
    if (this.selectedSquadIds.length === 0) this.clearSelection();
  }

  private alivePlayerSquads(): readonly Readonly<SquadState>[] {
    return this.getControlSnapshot().squads
      .filter((squad) => squad.alive && squad.faction === this.playerFaction);
  }

  private groupSquadIds(group: G42BattleGroup): string[] {
    return this.roster
      .filter((entry) => this.groupBySquadId.get(entry.squadId) === group)
      .map((entry) => entry.squadId);
  }

  private clearObjectiveIntents(squadIds: readonly string[]): void {
    for (const squadId of squadIds) this.objectiveIntents.delete(squadId);
  }

  private nextCommandId(squadId: string, orderKind: G42ContextualOrderKind): string {
    this.commandSequence += 1;
    return `${this.commandPort.actorId}:g42:${this.commandSequence}:${orderKind}:${squadId}`;
  }

  private nextOperationId(orderKind: G42ContextualOrderKind): string {
    this.operationSequence += 1;
    return `${this.commandPort.actorId}:g42-operation:${this.operationSequence}:${orderKind}`;
  }

  private snapshotOperation(operation: Readonly<PendingOperation>): G42GroupCommandResult {
    const perSquadResults = operation.perSquadResults.map((result) => ({
      ...result,
      target: typeof result.target === 'object' && result.target !== null
        ? { ...result.target }
        : result.target,
    }));
    return deepFreeze({
      operationId: operation.operationId,
      orderKind: operation.orderKind,
      acceptedCount: perSquadResults.filter((result) => result.status === 'ACCEPTED').length,
      rejectedCount: perSquadResults.filter((result) => result.status === 'REJECTED').length,
      pendingCount: perSquadResults.filter((result) => result.status === 'PENDING').length,
      perSquadResults,
    });
  }

  private assertBothGroupsActive(): void {
    if (this.groupSquadIds('PRIMARY').length === 0 || this.groupSquadIds('SECONDARY').length === 0) {
      throw new RangeError('Interaction V2 requires at least one squad in each active Battle Group.');
    }
  }
}

export function classifyG42PointerRelease(
  movementPx: number,
  startedOnUi: boolean,
): G42PointerReleaseKind {
  if (startedOnUi) return 'UI';
  return movementPx > CAMERA_DRAG_THRESHOLD_PX ? 'CAMERA_DRAG' : 'WORLD_TAP';
}

/** Tracks peak travel so a drag that returns near its origin cannot become a tap. */
export function accumulateG42PointerMovement(
  previousMaximumPx: number,
  origin: Readonly<Point>,
  current: Readonly<Point>,
): number {
  return Math.max(previousMaximumPx, distance(origin, current));
}

/** Formal input priority: UI > own squad > visible enemy > objective > ground. */
export function resolveG42HitPriority(candidates: Readonly<G42HitCandidates>): G42ResolvedHit {
  if (candidates.uiConsumed) return { kind: 'UI' };
  if (candidates.ownSquadId) return { kind: 'OWN_SQUAD', squadId: candidates.ownSquadId };
  if (candidates.visibleEnemySquadId) {
    return { kind: 'ENEMY_SQUAD', squadId: candidates.visibleEnemySquadId };
  }
  if (candidates.objectiveId) return { kind: 'OBJECTIVE', objectiveId: candidates.objectiveId };
  if (candidates.ground) return { kind: 'GROUND', position: { ...candidates.ground } };
  return { kind: 'NONE' };
}

function nearestObjectiveBlocker(
  squad: Readonly<SquadState>,
  objective: Readonly<PublicObjectiveView>,
  observedSquads: readonly Readonly<SquadState>[],
  playerFaction: ControlFaction,
): Readonly<SquadState> | null {
  return observedSquads
    .filter((candidate) => candidate.alive && candidate.faction !== playerFaction)
    .map((candidate) => ({
      squad: candidate,
      fromSquad: distance(squad.position, candidate.position),
      fromObjective: distance(objective.position, candidate.position),
    }))
    .filter(({ fromSquad, fromObjective }) =>
      fromSquad <= OBJECTIVE_ENGAGE_DISTANCE || fromObjective <= objective.radius + OBJECTIVE_ENGAGE_DISTANCE * 0.55)
    .sort((left, right) => left.fromSquad - right.fromSquad || left.squad.squadId.localeCompare(right.squad.squadId))[0]?.squad ?? null;
}

function commandTarget(command: GameplayCommand): Point | string | undefined {
  if (command.kind === 'MOVE') return { ...command.target };
  if (command.kind === 'ATTACK') return command.targetSquadId;
  return undefined;
}

function toPerSquadResult(command: GameplayCommand, result: Readonly<CommandResult>): G42PerSquadCommandResult {
  return {
    squadId: command.squadId,
    commandId: result.commandId,
    status: result.accepted ? 'ACCEPTED' : 'REJECTED',
    accepted: result.accepted,
    queued: false,
    reasonCode: result.reasonCode,
    target: commandTarget(command),
  };
}

function rejection(commandId: string, reasonCode: CommandReasonCode): CommandResult {
  return {
    accepted: false,
    commandId,
    reasonCode,
    debugMessage: `Interaction preflight rejected ${reasonCode}.`,
    appliedTick: -1,
  };
}

function cloneCommand(command: GameplayCommand): GameplayCommand {
  return command.kind === 'MOVE' ? { ...command, target: { ...command.target } } : { ...command };
}

function offset(center: Readonly<Point>, angle: number, radius: number): Point {
  return {
    x: center.x + Math.cos(angle) * radius,
    y: center.y + Math.sin(angle) * radius,
  };
}

function invalidPoint(): Point {
  return { x: Number.NaN, y: Number.NaN };
}

function isFinitePoint(point: Readonly<Point>): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

function distance(left: Readonly<Point>, right: Readonly<Point>): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
