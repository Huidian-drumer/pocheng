import type { ControlFaction, GameplayRole, Point, SquadOrderKind } from '../../game/g1/types';
import type {
  ObjectiveId,
  ObjectiveKind,
  ObjectiveStatus,
  RallyId,
  RallyIdentity,
  WorldPoint3,
} from '../../game/g2/types';
import type { DeploymentBattleInteractionMode } from '../../game/g4/DeploymentBattleController';
import type { G4HalfEndReason, G4HalfPhase } from '../../game/g4/types';

export const G45_PRESENTATION_PROTOCOL_VERSION = 1 as const;

export type GameplayAnimationIntent = 'IDLE' | 'MOVE' | 'ATTACK' | 'HIT' | 'DEATH' | 'HOLD';

export interface GameplayCoordinateContract {
  readonly gameplayPlane: 'XY';
  readonly worldPlane: 'XZ';
  readonly gameXMapsTo: 'WORLD_X';
  readonly gameYMapsTo: 'NEGATIVE_WORLD_Z';
  readonly north: 'NEGATIVE_GAME_Y';
  readonly facingUnit: 'DEGREES';
  readonly facingZero: 'MAP_NORTH_WORLD_POSITIVE_Z';
  readonly facingPositive: 'CLOCKWISE';
  readonly gameplayOrigin: Readonly<Point>;
  readonly worldOrigin: Readonly<WorldPoint3>;
  readonly gameXWorldAxis: Readonly<WorldPoint3>;
  readonly gameYWorldAxis: Readonly<WorldPoint3>;
  readonly worldUnitsPerGameplayUnit: number;
  readonly mappingAuthority: 'MAP_GAMEPLAY_DEFINITION';
  /** The scene adapter owns the final scale and terrain-height sample. */
  readonly sceneScaleAuthority: 'TUANJIE_SCENE_ADAPTER';
}

export interface GameplayPresentationUnitSnapshot {
  readonly unitId: string;
  readonly squadId: string;
  readonly formationIndex: number;
  readonly faction: ControlFaction;
  readonly role: GameplayRole;
  readonly position2D: Readonly<Point>;
  /** Degrees: zero is map north / world +Z and positive rotation is clockwise. */
  readonly facing: number;
  readonly alive: boolean;
  readonly hp: number;
  readonly maxHp: number;
  readonly order: SquadOrderKind;
  readonly state: SquadOrderKind;
  readonly currentObjective: ObjectiveId | null;
  readonly visible: boolean;
  readonly animationIntent: GameplayAnimationIntent;
}

export interface GameplayPresentationObjectiveSnapshot {
  readonly objectiveId: ObjectiveId;
  readonly kind: ObjectiveKind;
  readonly owner: ControlFaction;
  readonly captureProgress: number;
  readonly contested: boolean;
  readonly capturingFaction: ControlFaction | null;
  readonly status: ObjectiveStatus;
  readonly position2D: Readonly<Point>;
  readonly radius: number;
}

export interface GameplayPresentationDeploymentZone {
  readonly rallyId: RallyId;
  readonly identity: RallyIdentity;
  readonly center: Readonly<Point>;
  readonly radius: number;
}

export interface GameplayPresentationRosterEntry {
  readonly squadId: string;
  readonly role: GameplayRole;
}

export interface GameplayPresentationRoleAvailability {
  readonly role: GameplayRole;
  readonly remaining: number;
  readonly deployedAlive: number;
  readonly dead: number;
}

export interface GameplayPresentationDeploymentState {
  readonly mode: DeploymentBattleInteractionMode;
  readonly selectedRole: GameplayRole | null;
  readonly roleAvailability: readonly GameplayPresentationRoleAvailability[];
}

export interface GameplayPresentationRallyState {
  readonly remaining: 0 | 1;
  readonly selectableObjectives: readonly ObjectiveId[];
  readonly squadTasks: readonly Readonly<{ squadId: string; objectiveId: ObjectiveId }>[];
}

export interface GameplayPresentationCommandPoints {
  readonly faction: ControlFaction;
  readonly current: number;
  readonly maximum: number;
}

export interface GameplayPresentationResult {
  readonly reason: G4HalfEndReason;
  readonly elapsedCombatTime: number;
  readonly remainingCombatTime: number;
  readonly attackerScore: number;
  readonly defenderScore: number;
}

/**
 * Read-only boundary consumed by Tuanjie. It intentionally contains neither a
 * mutable Simulation reference nor hidden enemy squads.
 */
export interface GameplayPresentationSnapshot {
  readonly protocolVersion: typeof G45_PRESENTATION_PROTOCOL_VERSION;
  readonly matchId: string;
  readonly snapshotSequence: number;
  readonly tick: number;
  readonly fixedStepSeconds: 0.05;
  readonly mapId: 'MAP01_FRONTIER_VILLAGE';
  readonly layoutId: string;
  readonly layoutVersion: string;
  readonly contentHash: string;
  readonly coordinateContract: Readonly<GameplayCoordinateContract>;
  readonly halfPhase: G4HalfPhase;
  readonly combatTimer: Readonly<{
    elapsedSeconds: number;
    remainingSeconds: number;
  }>;
  readonly playerFaction: 'BLUE';
  readonly aiFaction: 'RED';
  readonly rallyConfiguration: Readonly<{
    primaryRally: RallyId;
    secondaryRally: RallyId;
  }>;
  readonly activeDeploymentZones: readonly GameplayPresentationDeploymentZone[];
  readonly remainingDeploymentRoster: readonly GameplayPresentationRosterEntry[];
  /** Own squads plus enemies currently visible to the player. */
  readonly units: readonly GameplayPresentationUnitSnapshot[];
  readonly visibleEnemyUnits: readonly GameplayPresentationUnitSnapshot[];
  readonly objectives: readonly GameplayPresentationObjectiveSnapshot[];
  readonly publicObjectiveState: readonly GameplayPresentationObjectiveSnapshot[];
  readonly commandPoints: Readonly<GameplayPresentationCommandPoints>;
  readonly deployment: Readonly<GameplayPresentationDeploymentState>;
  readonly rally: Readonly<GameplayPresentationRallyState>;
  readonly result: Readonly<GameplayPresentationResult> | null;
}

export type GameplayPresentationEventKind =
  | 'UNIT_SPAWNED'
  | 'UNIT_DIED'
  | 'ATTACK_STARTED'
  | 'HIT'
  | 'OBJECTIVE_CAPTURE_STARTED'
  | 'OBJECTIVE_CONTESTED'
  | 'OBJECTIVE_CAPTURED'
  | 'RALLY_USED'
  | 'CORE_SUCCESS'
  | 'TIMEOUT'
  | 'PLAYER_DEPLOYMENT_SELECTED'
  | 'PLAYER_DEPLOYED'
  | 'RALLY_COMMAND_USED';

export interface GameplayPresentationEvent {
  readonly protocolVersion: typeof G45_PRESENTATION_PROTOCOL_VERSION;
  readonly sequence: number;
  readonly matchId: string;
  readonly tick: number;
  readonly timeSeconds: number;
  readonly kind: GameplayPresentationEventKind;
  readonly unitId?: string;
  readonly squadId?: string;
  readonly objectiveId?: ObjectiveId;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface GameplayPresentationEventBatch {
  readonly protocolVersion: typeof G45_PRESENTATION_PROTOCOL_VERSION;
  readonly matchId: string;
  readonly afterSequence: number;
  readonly latestSequence: number;
  readonly events: readonly GameplayPresentationEvent[];
}
