import type { GroundNavigationMap, GroundObstacle } from '../g1/groundNavigation';
import type {
  ControlFaction,
  GameplayRole,
  Point,
  SquadOrderKind,
  SquadState,
} from '../g1/types';
import type { GameplayCoordinateMappingDefinition, MapCameraBoundsDefinition } from '../g2/types';

export const SIDE_ASSAULT_MODE_ID = 'SIDE_ASSAULT_MODE_V1' as const;
export const SIDE_ASSAULT_MAP_LAYOUT_VERSION = 'NO328_SIDE_ASSAULT_V1' as const;
export const SIDE_ASSAULT_FIXED_STEP_SECONDS = 0.05 as const;

export type SideAssaultRouteId = 'MAIN' | 'FLANK';
export type SideAssaultStructureId = 'TOWER_01' | 'CORE_01';
export type SideAssaultAnchorId = 'GARRISON_FRONT' | 'GARRISON_CORE' | 'RESERVE_ANCHOR';
export type SideAssaultStageKind = 'CAMP' | 'APPROACH' | 'TOWER' | 'CORE';
export type SideAssaultCommandKind = 'ADVANCE' | 'ATTACK_TOWER' | 'RALLY' | 'TURN' | 'RETREAT';
export type SideAssaultTaskKind = SideAssaultCommandKind | 'HOLD';
export type SideAssaultPhase = 'PREPARATION' | 'COMBAT' | 'RESULT';
export type SideAssaultResultReason = 'CORE_DESTROYED' | 'TIMEOUT' | 'FORCE_EXHAUSTED';
export type SideAssaultStructureStatus = 'ACTIVE' | 'DESTROYED';
export type SideAssaultAnimationIntent = 'IDLE' | 'MOVE' | 'ATTACK' | 'DEATH' | 'HOLD';

export interface SideAssaultSceneBinding {
  readonly scenePath: string;
  readonly environmentRootPath: string;
}

export interface SideAssaultSortieCampDefinition {
  readonly id: string;
  readonly label: string;
  readonly routeId: SideAssaultRouteId;
  readonly center: Readonly<Point>;
  readonly sortieSlots: readonly Readonly<Point>[];
  readonly sceneObjectPath: string;
}

export interface SideAssaultRouteStageDefinition {
  readonly id: string;
  readonly label: string;
  readonly kind: SideAssaultStageKind;
  readonly anchor: Readonly<Point>;
  readonly sceneObjectPath: string;
}

export interface SideAssaultRouteConnectorDefinition {
  readonly id: string;
  readonly fromStageId: string;
  readonly toStageId: string;
  readonly waypoints: readonly Readonly<Point>[];
}

export interface SideAssaultRouteDefinition {
  readonly id: SideAssaultRouteId;
  readonly label: string;
  readonly campId: string;
  readonly stages: readonly SideAssaultRouteStageDefinition[];
  readonly connectors: readonly SideAssaultRouteConnectorDefinition[];
}

export interface SideAssaultCrossConnectorDefinition {
  readonly id: string;
  readonly fromRouteId: SideAssaultRouteId;
  readonly toRouteId: SideAssaultRouteId;
  readonly fromStageId: string;
  readonly toStageId: string;
  readonly waypoints: readonly Readonly<Point>[];
}

export interface SideAssaultStructureDefinition {
  readonly id: SideAssaultStructureId;
  readonly label: string;
  readonly center: Readonly<Point>;
  readonly footprint: readonly Readonly<Point>[];
  readonly attackStations: readonly Readonly<Point>[];
  readonly sceneObjectPath: string;
}

export interface SideAssaultMapBindingDefinition {
  readonly schemaVersion: 1;
  readonly modeId: typeof SIDE_ASSAULT_MODE_ID;
  readonly mapId: 'MAP01_FRONTIER_VILLAGE';
  readonly layoutId: typeof SIDE_ASSAULT_MODE_ID;
  readonly mapLayoutVersion: typeof SIDE_ASSAULT_MAP_LAYOUT_VERSION;
  readonly contentHash: string;
  readonly navigationSource: Readonly<{
    layoutId: 'NO328_RUSH_RIVER_V1';
    contentHash: string;
    obstaclePolicy: 'INHERIT_NAVIGATION_PLUS_ADDITIONS' | 'REPLACE_WITH_ADDITIONS';
  }>;
  readonly sceneBinding: Readonly<SideAssaultSceneBinding>;
  readonly world: Readonly<{ width: number; height: number }>;
  readonly coordinateMapping: Readonly<GameplayCoordinateMappingDefinition>;
  readonly cameraBounds: Readonly<MapCameraBoundsDefinition>;
  readonly sortieCamps: Readonly<Record<SideAssaultRouteId, SideAssaultSortieCampDefinition>>;
  readonly routes: Readonly<Record<SideAssaultRouteId, SideAssaultRouteDefinition>>;
  readonly crossConnectors: readonly SideAssaultCrossConnectorDefinition[];
  readonly structures: Readonly<Record<SideAssaultStructureId, SideAssaultStructureDefinition>>;
  readonly defenderAnchors: Readonly<Record<SideAssaultAnchorId, Readonly<Point>>>;
  readonly additionalNavigationObstacles: readonly Readonly<GroundObstacle>[];
  readonly lineOfSightBlockerIds: readonly string[];
}

export interface SideAssaultRuntimeMap {
  readonly binding: Readonly<SideAssaultMapBindingDefinition>;
  readonly navigation: Readonly<GroundNavigationMap>;
}

export interface SideAssaultConfig {
  readonly configId: 'NO328_SIDE_ASSAULT_DEV_CONFIG_S0';
  readonly configVersion: '1.0.0';
  readonly status: 'DEV_TEST_CONFIG_NOT_FINAL_BALANCE';
  readonly sourceConfigId: 'NO328_BREAKTHROUGH_DEV_TEST_CONFIG_B0';
  readonly fixedStepSeconds: typeof SIDE_ASSAULT_FIXED_STEP_SECONDS;
  readonly preparationSeconds: number;
  readonly combatSeconds: number;
  readonly ordinaryDamageMultiplier: number;
  readonly rallyUses: 1;
  readonly pursuit: Readonly<{
    maxTicks: number;
    maxDistanceFromOrigin: number;
  }>;
  readonly defenderMinimumAssignmentTicks: number;
  readonly tower: Readonly<{
    maxHp: number;
    baseDamage: number;
    resolvedDamage: number;
    attackIntervalTicks: number;
    range: number;
    projectileFlightTicks: number;
    singleTarget: true;
  }>;
  readonly core: Readonly<{
    maxHp: number;
    canAttack: false;
  }>;
  readonly roster: readonly Readonly<SideAssaultRosterEntry>[];
}

export interface SideAssaultRosterEntry {
  readonly squadId: string;
  readonly role: GameplayRole;
}

export interface SideAssaultStructureState {
  readonly structureId: SideAssaultStructureId;
  readonly hp: number;
  readonly maxHp: number;
  readonly status: SideAssaultStructureStatus;
  readonly position: Readonly<Point>;
}

export type SideAssaultStationFormationLayer =
  | 'MELEE_FRONT'
  | 'RANGED_REAR'
  | 'RANGED_FRONT_FALLBACK';

export interface SideAssaultTaskState {
  readonly squadId: string;
  readonly command: SideAssaultTaskKind;
  readonly routeId: SideAssaultRouteId;
  readonly targetRouteId: SideAssaultRouteId | null;
  readonly stageId: string;
  readonly stageIndex: number;
  readonly connectorId: string | null;
  readonly waypointIndex: number;
  readonly targetStructureId: SideAssaultStructureId | null;
  readonly rallyPoint: Readonly<Point> | null;
  readonly stationId: string | null;
  readonly station: Readonly<Point> | null;
  readonly stationFormationLayer: SideAssaultStationFormationLayer | null;
  readonly actualPosition: Readonly<Point>;
  readonly status:
    | 'ROUTING'
    | 'AT_FRONTAGE'
    | 'RALLYING'
    | 'RETREATING'
    | 'HOLDING'
    | 'WAITING_FOR_FRONTAGE'
    | 'PURSUING'
    | 'RETURNING_TO_ROUTE';
  readonly temporaryTargetSquadId: string | null;
  readonly pursuitOrigin: Readonly<Point> | null;
  readonly pursuitTicks: number;
  readonly returnAnchor: Readonly<Point> | null;
  readonly laneOffset: number;
  readonly structureHitCount: number;
}

export interface SideAssaultProjectileState {
  readonly attackId: string;
  readonly sourceStructureId: 'TOWER_01';
  readonly targetSquadId: string;
  readonly launchTick: number;
  readonly hitTick: number;
  readonly baseDamage: number;
  readonly resolvedDamage: number;
}

export interface SideAssaultResult {
  readonly reason: SideAssaultResultReason;
  readonly elapsedSeconds: number;
  readonly towerStatus: SideAssaultStructureStatus;
  readonly coreRemainingHp: number;
  readonly playerSquadLosses: number;
  readonly defenderSquadLosses: number;
}

export interface SideAssaultCommandState {
  readonly lastCommand: SideAssaultCommandKind | null;
  readonly lastAccepted: boolean | null;
  readonly lastReason: string | null;
  readonly rallyRemaining: 0 | 1;
  readonly allowedCommands: readonly SideAssaultCommandKind[];
}

export interface SideAssaultSnapshot {
  readonly modeId: typeof SIDE_ASSAULT_MODE_ID;
  readonly configId: SideAssaultConfig['configId'];
  readonly configVersion: SideAssaultConfig['configVersion'];
  readonly rulesBuildId: string;
  readonly rulesBuildHash: string;
  readonly matchId: string;
  readonly snapshotSequence: number;
  readonly mapId: 'MAP01_FRONTIER_VILLAGE';
  readonly layoutId: typeof SIDE_ASSAULT_MODE_ID;
  readonly mapLayoutVersion: typeof SIDE_ASSAULT_MAP_LAYOUT_VERSION;
  readonly contentHash: string;
  readonly mapHash: string;
  readonly tick: number;
  readonly fixedStepSeconds: typeof SIDE_ASSAULT_FIXED_STEP_SECONDS;
  readonly phase: SideAssaultPhase;
  readonly preparationElapsedSeconds: number;
  readonly preparationRemainingSeconds: number;
  readonly combatElapsedSeconds: number;
  readonly combatRemainingSeconds: number;
  readonly playerFaction: 'BLUE';
  readonly defenderFaction: 'RED';
  readonly squads: readonly Readonly<SquadState>[];
  readonly structures: readonly Readonly<SideAssaultStructureState>[];
  readonly tasks: readonly Readonly<SideAssaultTaskState>[];
  readonly pendingProjectiles: readonly Readonly<SideAssaultProjectileState>[];
  readonly reserveRoster: readonly Readonly<SideAssaultRosterEntry>[];
  readonly selectedRole: GameplayRole | null;
  readonly selectedRoute: SideAssaultRouteId | null;
  readonly commandState: Readonly<SideAssaultCommandState>;
  readonly result: Readonly<SideAssaultResult> | null;
}

export type SideAssaultEventKind =
  | 'PHASE_CHANGED'
  | 'ROLE_SELECTED'
  | 'ROUTE_SELECTED'
  | 'SORTIE'
  | 'COMMAND'
  | 'COMMAND_REJECTED'
  | 'ROUTE_STAGE_REACHED'
  | 'ROUTE_CONNECTOR_ENTERED'
  | 'STRUCTURE_STATION_ASSIGNED'
  | 'STRUCTURE_STATION_RELEASED'
  | 'ATTACK_STARTED'
  | 'SQUAD_HIT'
  | 'SQUAD_DIED'
  | 'STRUCTURE_HIT'
  | 'STRUCTURE_DESTROYED'
  | 'TOWER_PROJECTILE_LAUNCHED'
  | 'TOWER_PROJECTILE_HIT'
  | 'TOWER_PROJECTILE_CANCELLED'
  | 'RESULT';

export interface SideAssaultEvent {
  readonly sequence: number;
  readonly matchId: string;
  readonly tick: number;
  readonly timeSeconds: number;
  readonly kind: SideAssaultEventKind;
  readonly squadId?: string;
  readonly targetSquadId?: string;
  readonly structureId?: SideAssaultStructureId;
  readonly routeId?: SideAssaultRouteId;
  readonly attackId?: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface SideAssaultPresentationUnit {
  readonly unitId: string;
  readonly squadId: string;
  readonly formationIndex: number;
  readonly faction: ControlFaction;
  readonly role: GameplayRole;
  readonly position2D: Readonly<Point>;
  readonly alive: boolean;
  readonly hp: number;
  readonly maxHp: number;
  readonly order: SquadOrderKind;
  readonly visible: boolean;
  readonly routeId: SideAssaultRouteId | null;
  readonly task: SideAssaultTaskKind | null;
  readonly facing: number;
  readonly animationIntent: SideAssaultAnimationIntent;
}

export interface SideAssaultPresentationEntity {
  readonly id: string;
  readonly kind: 'SQUAD' | 'STRUCTURE';
  readonly teamId: 'BLUE' | 'RED';
  readonly roleId: GameplayRole | null;
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly alive: boolean;
  readonly status: string;
  readonly routeId: SideAssaultRouteId | null;
  readonly task: SideAssaultTaskKind | null;
}

export interface SideAssaultPresentationSnapshot extends SideAssaultSnapshot {
  readonly protocolVersion: 1;
  readonly coordinateContract: Readonly<GameplayCoordinateMappingDefinition>;
  readonly phaseTimer: Readonly<{
    phase: SideAssaultPhase;
    elapsedSeconds: number;
    remainingSeconds: number;
    totalSeconds: number;
  }>;
  readonly combatTimer: Readonly<{ elapsedSeconds: number; remainingSeconds: number }>;
  readonly aiFaction: 'RED';
  /** Intentionally empty: this mode has no click-to-place world deployment surface. */
  readonly activeDeploymentZones: readonly never[];
  readonly remainingDeploymentRoster: readonly Readonly<SideAssaultRosterEntry>[];
  readonly units: readonly Readonly<SideAssaultPresentationUnit>[];
  readonly visibleEnemyUnits: readonly Readonly<SideAssaultPresentationUnit>[];
  readonly routes: readonly Readonly<SideAssaultRouteDefinition>[];
  readonly crossConnectors: readonly Readonly<SideAssaultCrossConnectorDefinition>[];
  readonly selectedRoleId: GameplayRole | null;
  readonly rally: Readonly<{
    mode: 'IDLE';
    remaining: 0 | 1;
    selectableTargets: readonly SideAssaultStructureId[];
    squadTasks: readonly Readonly<SideAssaultTaskState>[];
  }>;
  readonly clockSec: number;
  readonly roleId: GameplayRole | null;
  readonly playerUnitId: string | null;
  readonly isDeployed: boolean;
  readonly statusText: string;
  readonly objectiveText: string;
  readonly winnerId: 'BLUE' | 'RED' | null;
  readonly entities: readonly Readonly<SideAssaultPresentationEntity>[];
  readonly events: readonly Readonly<SideAssaultEvent>[];
  readonly routeId: SideAssaultRouteId | null;
  readonly currentRoute: SideAssaultRouteId | null;
  readonly targetRoute: SideAssaultRouteId | null;
  readonly task: SideAssaultTaskKind | null;
}

export interface SideAssaultActionResult {
  readonly accepted: boolean;
  readonly reason:
    | 'OK'
    | 'NOT_ACTIVE'
    | 'NOT_COMBAT'
    | 'NO_ROLE_SELECTED'
    | 'NO_ROUTE_SELECTED'
    | 'ROLE_EXHAUSTED'
    | 'NO_SORTIED_SQUADS'
    | 'INVALID_ROUTE'
    | 'INVALID_RALLY_POINT'
    | 'RALLY_ALREADY_USED'
    | 'TARGET_DESTROYED'
    | 'NO_SQUAD_ACCEPTED';
  readonly squadId?: string;
  readonly acceptedSquadCount?: number;
}

export interface SideAssaultCommandRequest {
  readonly kind: SideAssaultCommandKind;
  readonly routeId?: SideAssaultRouteId;
  readonly point?: Readonly<Point>;
}
