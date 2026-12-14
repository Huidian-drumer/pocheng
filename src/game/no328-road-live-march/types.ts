import type { GameplayRole, Point, SquadOrderKind, SquadState } from '../g1/types';

export const ROAD_LIVE_MARCH_MODE_ID = 'NO328_ORIGINAL_ROAD_LIVE_MARCH_V1' as const;
export const ROAD_LIVE_MARCH_FIXED_STEP_SECONDS = 0.05 as const;
export type RoadLiveMarchUiRouteId = 'MAIN' | 'FLANK';
export type RoadLiveMarchContractRouteId = 'BLUE' | 'YELLOW';
export type RoadLiveMarchPhase = 'PREPARATION' | 'COMBAT' | 'RESULT';
export type RoadLiveMarchStructureId = 'TOWER_01' | 'CORE_01';
export type RoadLiveMarchResultReason = 'CORE_DESTROYED' | 'TIMEOUT' | 'FORCE_EXHAUSTED';

export interface RoadLiveMarchRosterEntry {
  readonly rosterId: string;
  readonly role: GameplayRole;
}

export interface RoadLiveMarchTaskState {
  readonly squadId: string;
  readonly routeId: RoadLiveMarchUiRouteId;
  readonly contractRouteId: RoadLiveMarchContractRouteId;
  readonly task: 'MARCH' | 'COMBAT' | 'STRUCTURE_ATTACK';
  readonly status:
    | 'ROUTING'
    | 'WAITING_FOR_HEADWAY'
    | 'WAITING_FOR_BRIDGE'
    | 'ENGAGING'
    | 'RETURNING_TO_ROUTE'
    | 'MOVING_TO_STRUCTURE'
    | 'WAITING_FOR_STRUCTURE_SLOT'
    | 'ATTACKING_STRUCTURE'
    | 'DEAD'
    | 'ARRIVED'
    | 'ARRIVED_SAFE_HOLD'
    | 'BLOCKED';
  readonly waypointIndex: number;
  readonly waypointCount: number;
  readonly fullWaypointCount: number;
  readonly currentSegmentId: string | null;
  readonly currentSegmentKind: string | null;
  readonly bridgeGroupId: string | null;
  /** Compatibility name consumed by the Windows bridge client. */
  readonly arrivalSlotId: string;
  readonly terminalSlotId: string;
  readonly terminalPosition: Readonly<Point>;
  /** True after either the exact goal or a reserved safe terminal is reached. */
  readonly reachedGoal: boolean;
  readonly reachedContractGoal: boolean;
  readonly waitReason: string | null;
  readonly temporaryTargetSquadId: string | null;
  readonly attackStationId: string | null;
  readonly attackStation: Readonly<Point> | null;
  readonly structureHitCount: number;
}

export type RoadLiveMarchEventKind =
  | 'PHASE_CHANGED'
  | 'ROLE_SELECTED'
  | 'ROUTE_SELECTED'
  | 'SORTIE'
  | 'SORTIE_REJECTED'
  | 'WAYPOINT_REACHED'
  | 'BRIDGE_LOCK_ACQUIRED'
  | 'BRIDGE_WAIT_STARTED'
  | 'BRIDGE_LOCK_RELEASED'
  | 'SAFE_HOLD_REACHED'
  | 'CONTRACT_GOAL_REACHED'
  | 'ATTACK_STARTED'
  | 'SQUAD_HIT'
  | 'SQUAD_DIED'
  | 'ROUTE_RESUMED'
  | 'STRUCTURE_STATION_ASSIGNED'
  | 'STRUCTURE_STATION_WAITING'
  | 'STRUCTURE_HIT'
  | 'STRUCTURE_DESTROYED'
  | 'TOWER_PROJECTILE_LAUNCHED'
  | 'TOWER_PROJECTILE_HIT'
  | 'RALLY_USED'
  | 'RESULT'
  | 'COMMAND_REJECTED';

export interface RoadLiveMarchEvent {
  readonly sequence: number;
  readonly matchId: string;
  readonly tick: number;
  readonly timeSeconds: number;
  readonly kind: RoadLiveMarchEventKind;
  readonly squadId?: string;
  readonly routeId?: RoadLiveMarchUiRouteId;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface RoadLiveMarchPresentationUnit {
  readonly unitId: string;
  readonly squadId: string;
  readonly formationIndex: number;
  readonly faction: 'BLUE' | 'RED';
  readonly role: GameplayRole;
  readonly position2D: Readonly<Point>;
  readonly alive: boolean;
  readonly hp: number;
  readonly maxHp: number;
  readonly order: SquadOrderKind;
  readonly visible: true;
  readonly routeId: RoadLiveMarchUiRouteId | null;
  readonly task: 'MARCH' | 'COMBAT' | 'STRUCTURE_ATTACK' | 'DEFEND' | null;
  readonly currentSegmentId: string | null;
  readonly currentSegmentKind: string | null;
  readonly facing: number;
  readonly animationIntent: 'IDLE' | 'MOVE' | 'ATTACK' | 'DEATH' | 'HOLD';
}

export interface RoadLiveMarchStructureState {
  readonly structureId: RoadLiveMarchStructureId;
  readonly hp: number;
  readonly maxHp: number;
  readonly status: 'ACTIVE' | 'DESTROYED';
  readonly position: Readonly<Point>;
}

export interface RoadLiveMarchResult {
  readonly winnerId: 'BLUE' | 'RED';
  readonly winner: 'BLUE' | 'RED';
  readonly reason: RoadLiveMarchResultReason;
  readonly elapsedSeconds: number;
  readonly towerStatus: 'ACTIVE' | 'DESTROYED';
  readonly coreRemainingHp: number;
  readonly playerSquadLosses: number;
  readonly defenderSquadLosses: number;
}

export interface RoadLiveMarchPresentationSnapshot {
  readonly protocolVersion: 1;
  readonly modeId: typeof ROAD_LIVE_MARCH_MODE_ID;
  readonly configId: 'NO328_ORIGINAL_ROAD_LIVE_MARCH_CONFIG_V1';
  readonly configVersion: '1.1.0';
  readonly rulesBuildId: string;
  readonly rulesBuildHash: string;
  readonly matchId: string;
  readonly snapshotSequence: number;
  readonly mapId: 'MAP01_FRONTIER_VILLAGE';
  readonly layoutId: typeof ROAD_LIVE_MARCH_MODE_ID;
  readonly mapLayoutVersion: 'NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1@1.1.0';
  readonly contentHash: string;
  readonly mapHash: string;
  readonly contractId: 'NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1';
  readonly contractVersion: '1.1.0';
  readonly contractHash: string;
  readonly tick: number;
  readonly fixedStepSeconds: typeof ROAD_LIVE_MARCH_FIXED_STEP_SECONDS;
  readonly phase: RoadLiveMarchPhase;
  readonly preparationElapsedSeconds: number;
  readonly preparationRemainingSeconds: number;
  readonly combatElapsedSeconds: number;
  readonly combatRemainingSeconds: number;
  readonly phaseTimer: Readonly<{ phase: RoadLiveMarchPhase; elapsedSeconds: number; remainingSeconds: number; totalSeconds: number }>;
  readonly combatTimer: Readonly<{ elapsedSeconds: number; remainingSeconds: number }>;
  readonly playerFaction: 'BLUE';
  readonly defenderFaction: 'RED';
  readonly aiFaction: 'RED';
  readonly squads: readonly Readonly<SquadState>[];
  readonly units: readonly Readonly<RoadLiveMarchPresentationUnit>[];
  readonly visibleEnemyUnits: readonly Readonly<RoadLiveMarchPresentationUnit>[];
  readonly structures: readonly Readonly<RoadLiveMarchStructureState>[];
  readonly tasks: readonly Readonly<RoadLiveMarchTaskState>[];
  readonly reserveRoster: readonly Readonly<RoadLiveMarchRosterEntry>[];
  readonly remainingDeploymentRoster: readonly Readonly<RoadLiveMarchRosterEntry>[];
  readonly activeDeploymentZones: readonly never[];
  readonly selectedRole: GameplayRole | null;
  readonly selectedRoleId: GameplayRole | null;
  readonly selectedRoute: RoadLiveMarchUiRouteId | null;
  readonly routeId: RoadLiveMarchUiRouteId | null;
  readonly currentRoute: RoadLiveMarchUiRouteId | null;
  readonly routes: readonly Readonly<{ id: RoadLiveMarchUiRouteId; label: string; contractRouteId: RoadLiveMarchContractRouteId }>[];
  readonly result: Readonly<RoadLiveMarchResult> | null;
  readonly winnerId: 'BLUE' | 'RED' | null;
  readonly commandState: Readonly<{
    lastCommand: string;
    lastAccepted: boolean;
    lastReason: string;
    rallyRemaining: number;
    allowedCommands: readonly string[];
  }>;
  readonly clockSec: number;
  readonly roleId: GameplayRole | null;
  readonly playerUnitId: string | null;
  readonly isDeployed: boolean;
  readonly statusText: string;
  readonly objectiveText: string;
  readonly coordinateContract: Readonly<{
    gameplayOrigin: Readonly<Point>;
    worldOrigin: Readonly<{ x: number; y: number; z: number }>;
    gameXWorldAxis: Readonly<{ x: number; y: number; z: number }>;
    gameYWorldAxis: Readonly<{ x: number; y: number; z: number }>;
    worldUnitsPerGameplayUnit: number;
    north: string;
  }>;
  readonly derivedNavigation: Readonly<{
    sourceObstacleCount: number;
    appendedFootprintCount: 2;
    obstacleCount: number;
    appendedFootprintIds: readonly string[];
  }>;
  readonly bridgeLocks: readonly Readonly<{ bridgeGroupId: string; squadId: string }>[];
  readonly events: readonly Readonly<RoadLiveMarchEvent>[];
}

export interface RoadLiveMarchActionResult {
  readonly accepted: boolean;
  readonly reason:
    | 'OK'
    | 'NOT_ACTIVE'
    | 'NO_ROLE_SELECTED'
    | 'NO_ROUTE_SELECTED'
    | 'ROLE_EXHAUSTED'
    | 'INVALID_ROUTE'
    | 'EXIT_OCCUPIED'
    | 'NO_SQUAD_ACCEPTED'
    | 'NO_SAFE_TERMINAL_SLOT'
    | 'RALLY_EXHAUSTED'
    | 'NO_ACTIVE_SQUADS';
  readonly squadId?: string;
  readonly acceptedSquadCount?: number;
}
