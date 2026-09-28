import type { GroundNavigationMap, GroundObstacle } from '../g1/groundNavigation';
import type {
  ControlFaction,
  GameplayRole,
  Point,
  SquadOrderKind,
  SquadState,
} from '../g1/types';
import type { GameplayCoordinateMappingDefinition, MapCameraBoundsDefinition } from '../g2/types';

export const BREAKTHROUGH_MODE_ID = 'NO328_BREAKTHROUGH_PROTOTYPE_V0' as const;
export const BREAKTHROUGH_FIXED_STEP_SECONDS = 0.05 as const;

export type BreakthroughDeploymentZoneId = 'DEPLOY_MAIN' | 'DEPLOY_FLANK';
export type BreakthroughStructureId = 'TOWER_01' | 'CORE_01';
export type BreakthroughAnchorId = 'GARRISON_FRONT' | 'GARRISON_CORE' | 'RESERVE_ANCHOR';
export type BreakthroughApproachId = 'MAIN_APPROACH' | 'FLANK_APPROACH';

export interface BreakthroughSceneBinding {
  readonly scenePath: string;
  readonly environmentRootPath: string;
}

export interface BreakthroughDeploymentZoneDefinition {
  readonly id: BreakthroughDeploymentZoneId;
  readonly center: Readonly<Point>;
  readonly radius: number;
  /**
   * Radius within which the currently selected squad's centre can legally be
   * placed. It is only populated on presentation snapshots; map definitions
   * continue to store the physical zone radius as the authority.
   */
  readonly legalPlacementRadius?: number;
  readonly sceneObjectPath: string;
}

export interface BreakthroughStructureDefinition {
  readonly id: BreakthroughStructureId;
  readonly center: Readonly<Point>;
  readonly footprint: readonly Readonly<Point>[];
  readonly attackStations: readonly Readonly<Point>[];
  readonly sceneObjectPath: string;
}

export interface BreakthroughMapBindingDefinition {
  readonly schemaVersion: 1;
  readonly modeId: typeof BREAKTHROUGH_MODE_ID;
  readonly mapId: 'MAP01_FRONTIER_VILLAGE';
  readonly layoutId: typeof BREAKTHROUGH_MODE_ID;
  readonly mapLayoutVersion: string;
  readonly contentHash: string;
  readonly navigationSource: Readonly<{
    layoutId: 'NO328_RUSH_RIVER_V1';
    contentHash: string;
    obstaclePolicy: 'INHERIT_NAVIGATION_PLUS_ADDITIONS';
  }>;
  readonly sceneBinding: Readonly<BreakthroughSceneBinding>;
  readonly world: Readonly<{ width: number; height: number }>;
  readonly coordinateMapping: Readonly<GameplayCoordinateMappingDefinition>;
  readonly cameraBounds: Readonly<MapCameraBoundsDefinition>;
  readonly deploymentZones: Readonly<Record<BreakthroughDeploymentZoneId, BreakthroughDeploymentZoneDefinition>>;
  readonly structures: Readonly<Record<BreakthroughStructureId, BreakthroughStructureDefinition>>;
  readonly defenderAnchors: Readonly<Record<BreakthroughAnchorId, Readonly<Point>>>;
  readonly approaches: Readonly<Record<BreakthroughApproachId, readonly Readonly<Point>[]>>;
  readonly additionalNavigationObstacles: readonly Readonly<GroundObstacle>[];
  readonly lineOfSightBlockerIds: readonly string[];
}

export interface BreakthroughRuntimeMap {
  readonly binding: Readonly<BreakthroughMapBindingDefinition>;
  readonly navigation: Readonly<GroundNavigationMap>;
}

export interface BreakthroughB0Config {
  readonly configId: 'NO328_BREAKTHROUGH_DEV_TEST_CONFIG_B0';
  readonly configVersion: '0.1.0';
  readonly status: 'DEV_TEST_CONFIG_NOT_FINAL_BALANCE';
  readonly fixedStepSeconds: typeof BREAKTHROUGH_FIXED_STEP_SECONDS;
  readonly preparationSeconds: 15;
  readonly combatSeconds: 150;
  readonly ordinaryDamageMultiplier: 0.55;
  readonly rallyUses: 1;
  readonly pursuit: Readonly<{
    maxSeconds: 2;
    maxTicks: 40;
    maxDistanceFromOrigin: 77.5;
  }>;
  readonly defenderMinimumAssignmentSeconds: 2;
  readonly defenderMinimumAssignmentTicks: 40;
  readonly tower: Readonly<{
    maxHp: 960;
    baseDamage: 27;
    resolvedDamage: 14.85;
    attackIntervalSeconds: 1.5;
    attackIntervalTicks: 30;
    range: 178.25;
    projectileFlightSeconds: 0.3;
    projectileFlightTicks: 6;
    singleTarget: true;
  }>;
  readonly core: Readonly<{
    maxHp: 1440;
    canAttack: false;
  }>;
  readonly sourceFields: Readonly<{
    infantrySquadMaxHp: Readonly<{ path: string; value: 240; formulaMultiplier: 4 | 6 }>;
    archerSquadBaseDamage: Readonly<{ path: string; value: 27 }>;
    archerSquadAttackRange: Readonly<{ path: string; value: 155; formulaMultiplier: 1.15 }>;
    ordinaryDamageMultiplier: Readonly<{ path: string; value: 0.55 }>;
  }>;
}

export type BreakthroughPhase = 'PREPARATION' | 'COMBAT' | 'RESULT';
export type BreakthroughResultReason = 'CORE_DESTROYED' | 'TIMEOUT' | 'FORCE_EXHAUSTED';
export type BreakthroughStructureStatus = 'ACTIVE' | 'DESTROYED';
export type BreakthroughStrategicTask = BreakthroughStructureId;
export type BreakthroughAnimationIntent = 'IDLE' | 'MOVE' | 'ATTACK' | 'DEATH' | 'HOLD';
export type BreakthroughEngagementState = 'ADVANCING' | 'PURSUING' | 'RETURNING_TO_TASK';
export type BreakthroughDefenderAssignmentKind =
  | 'GARRISON_FRONT'
  | 'GARRISON_CORE'
  | 'RESERVE'
  | 'TOWER_RESPONSE'
  | 'CORE_EMERGENCY';

export interface BreakthroughStructureState {
  readonly structureId: BreakthroughStructureId;
  readonly hp: number;
  readonly maxHp: number;
  readonly status: BreakthroughStructureStatus;
  readonly position: Readonly<Point>;
}

export type BreakthroughStationFormationLayer =
  | 'MELEE_FRONT'
  | 'RANGED_REAR'
  | 'RANGED_FRONT_FALLBACK';

export interface BreakthroughStationRejectionCounts {
  readonly reserved: number;
  readonly friendlyOccupied: number;
  readonly unreachable: number;
  readonly roleFallbackDeferred: number;
}

export interface BreakthroughSquadTaskState {
  readonly squadId: string;
  readonly strategicTarget: BreakthroughStrategicTask;
  readonly temporaryTargetSquadId: string | null;
  readonly pursuitOrigin: Readonly<Point> | null;
  readonly pursuitTicks: number;
  readonly engagementState: BreakthroughEngagementState;
  readonly reacquireBlockedTargetSquadId: string | null;
  readonly returnAnchor: Readonly<Point> | null;
  readonly failureReason: 'UNREACHABLE_ATTACK_STATION' | 'ATTACK_STATION_OCCUPIED' | null;
  /** Stable Simulation-owned structure frontage reservation. */
  readonly stationId: string | null;
  readonly station: Readonly<Point> | null;
  readonly stationFormationLayer: BreakthroughStationFormationLayer | null;
  /** Actual authoritative squad position at the same snapshot sequence. */
  readonly actualPosition: Readonly<Point>;
  /** Last evaluated legal candidate count and explicit rejection breakdown. */
  readonly stationCandidateCount: number;
  readonly stationRejections: Readonly<BreakthroughStationRejectionCounts>;
  readonly waitingSinceTick: number | null;
  readonly waitingDurationSeconds: number;
  /** Simulation-issued reachable point outside every structure attack candidate. */
  readonly waitingPosition: Readonly<Point> | null;
  readonly lastProgressTick: number;
  readonly lastProgressSeconds: number;
  readonly lastReassignmentTrigger: string | null;
  readonly structureHitCount: number;
}

export interface BreakthroughDefenderTaskState {
  readonly squadId: string;
  readonly assignment: BreakthroughDefenderAssignmentKind;
  readonly assignmentAnchor: Readonly<Point>;
  readonly assignmentStartedTick: number;
  readonly temporaryTargetSquadId: string | null;
  readonly pursuitOrigin: Readonly<Point> | null;
  readonly pursuitTicks: number;
  readonly engagementState: BreakthroughEngagementState;
  readonly reacquireBlockedTargetSquadId: string | null;
  readonly returnAnchor: Readonly<Point> | null;
}

export interface BreakthroughProjectileState {
  readonly attackId: string;
  readonly sourceStructureId: 'TOWER_01';
  readonly targetSquadId: string;
  readonly launchTick: number;
  readonly hitTick: number;
  readonly baseDamage: number;
  readonly resolvedDamage: number;
}

export interface BreakthroughResult {
  readonly reason: BreakthroughResultReason;
  readonly elapsedSeconds: number;
  readonly towerStatus: BreakthroughStructureStatus;
  readonly coreRemainingHp: number;
  readonly playerSquadLosses: number;
  readonly defenderSquadLosses: number;
}

export interface BreakthroughRosterEntry {
  readonly squadId: string;
  readonly role: GameplayRole;
}

export interface BreakthroughSnapshot {
  readonly modeId: typeof BREAKTHROUGH_MODE_ID;
  readonly configId: BreakthroughB0Config['configId'];
  readonly configVersion: BreakthroughB0Config['configVersion'];
  readonly rulesBuildId: string;
  readonly rulesBuildHash: string;
  readonly matchId: string;
  readonly snapshotSequence: number;
  readonly mapId: 'MAP01_FRONTIER_VILLAGE';
  readonly layoutId: typeof BREAKTHROUGH_MODE_ID;
  readonly mapLayoutVersion: string;
  readonly contentHash: string;
  readonly mapHash: string;
  readonly tick: number;
  readonly fixedStepSeconds: typeof BREAKTHROUGH_FIXED_STEP_SECONDS;
  readonly phase: BreakthroughPhase;
  readonly preparationElapsedSeconds: number;
  readonly preparationRemainingSeconds: number;
  readonly combatElapsedSeconds: number;
  readonly combatRemainingSeconds: number;
  readonly playerFaction: 'BLUE';
  readonly defenderFaction: 'RED';
  readonly squads: readonly Readonly<SquadState>[];
  readonly playerVisibleSquads: readonly Readonly<SquadState>[];
  readonly defenderVisiblePlayerSquads: readonly Readonly<SquadState>[];
  readonly structures: readonly Readonly<BreakthroughStructureState>[];
  readonly tasks: readonly Readonly<BreakthroughSquadTaskState>[];
  readonly defenderTasks: readonly Readonly<BreakthroughDefenderTaskState>[];
  readonly pendingProjectiles: readonly Readonly<BreakthroughProjectileState>[];
  readonly reserveRoster: readonly Readonly<BreakthroughRosterEntry>[];
  readonly selectedRole: GameplayRole | null;
  readonly rallyRemaining: 0 | 1;
  readonly result: Readonly<BreakthroughResult> | null;
}

export type BreakthroughEventKind =
  | 'PHASE_CHANGED'
  | 'PLAYER_DEPLOYMENT_SELECTED'
  | 'PLAYER_DEPLOYED'
  | 'COMMAND_REJECTED'
  | 'ORDER_CHANGED'
  | 'ATTACK_STARTED'
  | 'SQUAD_HIT'
  | 'SQUAD_DIED'
  | 'STRUCTURE_HIT'
  | 'STRUCTURE_DESTROYED'
  | 'STRUCTURE_STATION_ASSIGNED'
  | 'STRUCTURE_STATION_RELEASED'
  | 'STRUCTURE_STATION_WAITING'
  | 'TOWER_PROJECTILE_LAUNCHED'
  | 'TOWER_PROJECTILE_HIT'
  | 'TOWER_PROJECTILE_CANCELLED'
  | 'RALLY_USED'
  | 'RESULT';

export interface BreakthroughEvent {
  readonly sequence: number;
  readonly matchId: string;
  readonly tick: number;
  readonly timeSeconds: number;
  readonly kind: BreakthroughEventKind;
  readonly attackId?: string;
  readonly squadId?: string;
  readonly targetSquadId?: string;
  readonly structureId?: BreakthroughStructureId;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface BreakthroughPresentationUnit {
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
  readonly strategicTarget: BreakthroughStructureId | null;
  /** Degrees: zero is map north / world +Z; positive rotation is clockwise. */
  readonly facing: number;
  readonly animationIntent: BreakthroughAnimationIntent;
}

export interface BreakthroughPresentationSnapshot {
  readonly protocolVersion: 1;
  readonly modeId: typeof BREAKTHROUGH_MODE_ID;
  readonly configId: BreakthroughB0Config['configId'];
  readonly configVersion: BreakthroughB0Config['configVersion'];
  readonly rulesBuildId: string;
  readonly rulesBuildHash: string;
  readonly matchId: string;
  readonly snapshotSequence: number;
  readonly tick: number;
  readonly fixedStepSeconds: typeof BREAKTHROUGH_FIXED_STEP_SECONDS;
  readonly mapId: 'MAP01_FRONTIER_VILLAGE';
  readonly layoutId: typeof BREAKTHROUGH_MODE_ID;
  readonly mapLayoutVersion: string;
  readonly contentHash: string;
  readonly mapHash: string;
  readonly coordinateContract: Readonly<GameplayCoordinateMappingDefinition>;
  readonly phase: BreakthroughPhase;
  readonly preparationRemainingSeconds: number;
  readonly phaseTimer: Readonly<{
    phase: BreakthroughPhase;
    elapsedSeconds: number;
    remainingSeconds: number;
    totalSeconds: number;
  }>;
  readonly combatTimer: Readonly<{ elapsedSeconds: number; remainingSeconds: number }>;
  readonly playerFaction: 'BLUE';
  readonly aiFaction: 'RED';
  readonly activeDeploymentZones: readonly BreakthroughDeploymentZoneDefinition[];
  readonly remainingDeploymentRoster: readonly BreakthroughRosterEntry[];
  readonly units: readonly BreakthroughPresentationUnit[];
  readonly visibleEnemyUnits: readonly BreakthroughPresentationUnit[];
  readonly structures: readonly BreakthroughStructureState[];
  readonly pendingProjectiles: readonly BreakthroughProjectileState[];
  readonly selectedRole: GameplayRole | null;
  readonly rally: Readonly<{
    readonly mode: 'IDLE' | 'SELECTING_TARGET';
    remaining: 0 | 1;
    selectableTargets: readonly BreakthroughStructureId[];
        squadTasks: readonly Readonly<{
          squadId: string;
          structureId: BreakthroughStructureId;
          stationId: string | null;
          station: Readonly<Point> | null;
          stationFormationLayer: BreakthroughStationFormationLayer | null;
          waitingForStation: boolean;
          actualPosition: Readonly<Point>;
          candidateCount: number;
          candidateRejections: Readonly<BreakthroughStationRejectionCounts>;
          waitingSinceTick: number | null;
          waitingDurationSeconds: number;
          waitingPosition: Readonly<Point> | null;
          lastProgressTick: number;
          lastProgressSeconds: number;
          lastReassignmentTrigger: string | null;
          structureHitCount: number;
        }>[];
  }>;
  readonly result: Readonly<BreakthroughResult> | null;
}
