import type {
  CommandResult,
  ControlFaction,
  GameplayCommand,
  GameplayRole,
  Point,
  SquadOrderKind,
} from '../g1/types';
import type {
  HalfStatus,
  ObjectiveId,
  ObjectiveStatus,
  PublicObjectiveView,
  RallyId,
} from '../g2/types';

export type DefensePostId = ObjectiveId | 'CENTRAL_RESERVE';

export type DefenseAssignmentKind =
  | 'GARRISON'
  | 'RESERVE'
  | 'RESPOND'
  | 'RECAPTURE'
  | 'FALLBACK'
  | 'COMMAND_EMERGENCY'
  | 'BOUNDED_PURSUIT'
  | 'RETURN_HOME';

export interface DefenderSquadPlan {
  squadId: string;
  role: GameplayRole;
  postId: DefensePostId;
  homeObjectiveId: ObjectiveId;
  defenseAnchor: Point;
  centralReserve: boolean;
}

export interface DefenseAssignment {
  squadId: string;
  kind: DefenseAssignmentKind;
  postId: DefensePostId;
  targetObjectiveId: ObjectiveId | null;
  targetSquadId: string | null;
  targetPosition: Point;
  assignedTick: number;
  committedUntilTick: number;
  pursuitStartedTick: number | null;
  reason: string;
}

/**
 * Deliberately narrower than the Simulation squad state. The defense AI never
 * receives enemy paths, rally points, hidden cooldowns, or hidden squads.
 */
export interface AIObservedSquadView {
  squadId: string;
  faction: ControlFaction;
  role: GameplayRole;
  alive: boolean;
  hp: number;
  maxHp: number;
  position: Point;
  order: SquadOrderKind;
}

export interface AIOwnSquadView extends AIObservedSquadView {
  homeObjectiveId: ObjectiveId;
  defenseAnchor: Point;
  centralReserve: boolean;
}

export interface AIVisibleEnemySquadView extends AIObservedSquadView {
  visibility: 'VISIBLE_ENEMY';
}

export interface DefenseAIObservationView {
  observerFaction: 'RED';
  tick: number;
  halfStatus: HalfStatus;
  objectives: readonly PublicObjectiveView[];
  ownSquads: readonly AIOwnSquadView[];
  visibleEnemies: readonly AIVisibleEnemySquadView[];
}

export type ReinforcementRolePool = Readonly<Record<GameplayRole, number>>;

export interface DefenseAIResourceView {
  faction: 'RED';
  commandPoints: number;
  commandPointMaximum: number;
  commandPointRegenPerSecond: number;
  reinforcementPool: ReinforcementRolePool;
  reinforcementCooldownRemainingSeconds: number;
  supplyAreaSafe: boolean;
}

export interface ReinforcementRequestCommand {
  kind: 'REQUEST_REINFORCEMENT';
  role: GameplayRole;
}

/** G1 orders and G3 reinforcement requests share one authority boundary. */
export type G3UnifiedGameplayCommand = GameplayCommand | ReinforcementRequestCommand;

export interface ActorBoundG3CommandPort {
  readonly actorId: string;
  readonly faction: ControlFaction;
  getCurrentTick(): number;
  issue(
    commandId: string,
    command: G3UnifiedGameplayCommand,
    issuedTick?: number,
  ): G3CommandResult | null;
}

export interface G3CommandEnvelope {
  commandId: string;
  actorId: string;
  faction: 'RED';
  issuedTick: number;
  command: G3UnifiedGameplayCommand;
}

export type G3CommandReasonCode =
  | CommandResult['reasonCode']
  | 'ROLE_POOL_EMPTY'
  | 'REINFORCEMENT_COOLDOWN'
  | 'SUPPLY_AREA_UNSAFE'
  | 'SUPPLY_SPAWN_BLOCKED';

export interface G3CommandResult {
  accepted: boolean;
  commandId: string;
  reasonCode: G3CommandReasonCode;
  debugMessage: string;
  appliedTick: number;
  affectedEntityIds?: readonly string[];
}

export interface ThreatBreakdown {
  visibleEnemyCount: number;
  visibleRoleScore: number;
  proximityScore: number;
  capturePressureScore: number;
  commandCriticalBonus: number;
  total: number;
}

export interface ObjectiveThreatAssessment {
  objectiveId: ObjectiveId;
  status: ObjectiveStatus;
  captureProgress: number;
  nearestVisibleEnemyDistance: number | null;
  massAttackObserved: boolean;
  commandCritical: boolean;
  breakdown: ThreatBreakdown;
}

export type AIDecisionPriority =
  | 'COMMAND_CRITICAL'
  | 'SECONDARY_CAPTURING'
  | 'OBSERVED_MASS_ATTACK'
  | 'SECONDARY_STABLE'
  | 'BOUNDED_PURSUIT'
  | 'IDLE';

export interface AIDefenseDecision {
  tick: number;
  priority: AIDecisionPriority;
  objectiveId: ObjectiveId | null;
  assignments: readonly DefenseAssignment[];
  requestedReinforcementRole: GameplayRole | null;
  explanation: string;
}

export type G3TraceEventKind =
  | 'OBSERVATION_EVALUATED'
  | 'THREAT_UPDATED'
  | 'DECISION_MADE'
  | 'GAMEPLAY_COMMAND_ISSUED'
  | 'GAMEPLAY_COMMAND_RESULT'
  | 'REINFORCEMENT_SPAWNED'
  | 'SQUAD_MOVED'
  | 'OBJECTIVE_OUTCOME'
  | 'PURSUIT_ENDED';

export interface G3TraceEvent {
  sequence: number;
  tick: number;
  timeSeconds: number;
  kind: G3TraceEventKind;
  squadId?: string;
  objectiveId?: ObjectiveId;
  commandId?: string;
  message: string;
  details: Readonly<Record<string, string | number | boolean | null>>;
}

export interface G3DebugView {
  tick: number;
  directorUpdateInSeconds: number;
  commandCritical: boolean;
  threats: readonly ObjectiveThreatAssessment[];
  assignments: readonly DefenseAssignment[];
  resources: DefenseAIResourceView;
  lastDecision: AIDefenseDecision | null;
  recentTrace: readonly G3TraceEvent[];
}

export interface G3DefenseScenarioDescriptor {
  id:
    | 'IDLE'
    | 'NORTH_RESPONSE'
    | 'SECONDARY_LOST'
    | 'COMMAND_CRITICAL'
    | 'REINFORCEMENT'
    | 'BOUNDED_PURSUIT';
  label: string;
  rallyId?: RallyId;
}

