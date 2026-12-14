import type { GroundNavigationMap } from '../g1/groundNavigation';
import type {
  ControlFaction,
  GameplayRole,
  Point,
  SquadState,
  VillageControlState,
} from '../g1/types';

export type RallyId = 'NORTH_RALLY' | 'EAST_RALLY' | 'SOUTH_RALLY' | 'WEST_RALLY';
export type ObjectiveId = 'COMMAND' | 'BARRACKS' | 'WORKSHOP' | 'GRANARY';
export type ObjectiveKind = 'PRIMARY' | 'SECONDARY';
export type RallyIdentity = 'PRIMARY_RALLY' | 'SECONDARY_RALLY' | 'INACTIVE_RALLY';
export type RallyPairPolicy = 'ADJACENT_APPROVED' | 'OPPOSITE_PRODUCT_DEFERRED';

export interface CircularZone {
  center: Point;
  radius: number;
}

export interface RallyDefinition {
  id: RallyId;
  label: string;
  anchor: Point;
  deploymentZone: CircularZone;
  protectedZone: CircularZone;
  localVisionRadius: number;
  approachWaypoints: readonly [Point, Point];
  /** Gameplay-owned first objective for autonomous deployment from this Rally. */
  initialObjectiveId: ObjectiveId;
}

export interface ObjectiveDefinition {
  id: ObjectiveId;
  label: string;
  kind: ObjectiveKind;
  position: Point;
  radius: number;
  captureSeconds: number;
}

export interface WorldPoint3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Explicit, exporter-authored mapping between the gameplay plane and the 3D scene.
 * Simulation remains in gameplay X/Y; presentation consumes this contract only.
 */
export interface GameplayCoordinateMappingDefinition {
  gameplayOrigin: Point;
  worldOrigin: WorldPoint3;
  gameXWorldAxis: WorldPoint3;
  gameYWorldAxis: WorldPoint3;
  worldUnitsPerGameplayUnit: number;
  north: 'NEGATIVE_GAME_Y';
}

/** Spatial inputs used by G2/G3 fixtures and AI without moving their rules into scene data. */
export interface DefenderSpatialDefinition {
  garrisonAnchors: {
    commandShield: Point;
    commandArcher: Point;
    barracks: Point;
    workshop: Point;
    granary: Point;
    reserveInfantry: Point;
    reserveSpearman: Point;
  };
  reserveAnchor: Point;
  supplyArea: CircularZone;
  reinforcementSpawnPoints: readonly Point[];
  commandDefenseAnchor: Point;
}

export interface MapCameraBoundsDefinition {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  defaultFocus: Point;
  overviewFocus: Point;
}

/** Immutable, validated, single-source gameplay layout consumed by G2-G4 and G45. */
export interface MapGameplayDefinition {
  schemaVersion: 1;
  mapId: 'MAP01_FRONTIER_VILLAGE';
  layoutId: string;
  layoutVersion: string;
  contentHash: string;
  orientationKey: 'FIXED_WORLD_NORTH';
  world: { width: number; height: number };
  coordinateMapping: GameplayCoordinateMappingDefinition;
  cameraBounds: MapCameraBoundsDefinition;
  groundNavigation: GroundNavigationMap;
  villageDefenseArea: readonly Point[];
  rallies: Readonly<Record<RallyId, RallyDefinition>>;
  objectives: Readonly<Record<ObjectiveId, ObjectiveDefinition>>;
  defense: DefenderSpatialDefinition;
}

/** Compatibility name retained for existing G2 debug/rendering code. */
export type FrontierVillageMapDefinition = MapGameplayDefinition;

export interface FrontierVillageHalfConfig {
  attackerFaction: ControlFaction;
  defenderFaction: ControlFaction;
  primaryRally: RallyId;
  secondaryRally: RallyId;
}

export interface RallyRuntimeState {
  id: RallyId;
  active: boolean;
  identity: RallyIdentity;
}

export interface DeploymentRequest {
  squadId: string;
  faction: ControlFaction;
  role: GameplayRole;
  rallyId: RallyId;
  position?: Point;
}

export type DeploymentReasonCode =
  | 'OK'
  | 'WRONG_FACTION'
  | 'INACTIVE_RALLY'
  | 'OUTSIDE_DEPLOYMENT_ZONE'
  | 'INVALID_ROLE';

export interface DeploymentDecision {
  accepted: boolean;
  reasonCode: DeploymentReasonCode;
  rallyId: RallyId;
  rallyIdentity: RallyIdentity;
}

export type DefenderPlacementReasonCode =
  | 'OK'
  | 'WRONG_FACTION'
  | 'OUTSIDE_VILLAGE_DEFENSE_AREA'
  | 'RALLY_PROTECTED_ZONE';

export interface DefenderPlacementDecision {
  accepted: boolean;
  reasonCode: DefenderPlacementReasonCode;
}

export interface DefenderPlacementRequest {
  squadId: string;
  faction: ControlFaction;
  role: GameplayRole;
  position: Point;
  /** Optional retreat anchor supplied by later Gate fixtures. */
  rally?: Point;
}

export type ObjectiveStatus =
  | 'DEFENDER_CONTROLLED'
  | 'ATTACKER_CONTROLLED'
  | 'CAPTURING'
  | 'CONTESTED';

export interface ObjectiveState {
  id: ObjectiveId;
  kind: ObjectiveKind;
  owner: ControlFaction;
  capturingFaction: ControlFaction | null;
  progressSeconds: number;
  captureSeconds: number;
  captureProgress: number;
  contested: boolean;
  status: ObjectiveStatus;
}

export interface DefenderObjectiveModifiers {
  reinforcementCpCostDelta: number;
  cpRegenMultiplier: number;
  reinforcementCooldownMultiplier: number;
}

export type HalfStatus = 'ACTIVE' | 'CORE_SUCCESS';

export interface FrontierVillageSnapshot {
  mapId: FrontierVillageMapDefinition['mapId'];
  layoutId: FrontierVillageMapDefinition['layoutId'];
  tick: number;
  fixedStepSeconds: number;
  halfStatus: HalfStatus;
  config: Readonly<FrontierVillageHalfConfig>;
  pairPolicy: RallyPairPolicy;
  rallies: readonly RallyRuntimeState[];
  objectives: readonly ObjectiveState[];
  modifiers: Readonly<DefenderObjectiveModifiers>;
  control: Readonly<VillageControlState>;
}

export interface PublicObjectiveView extends ObjectiveState {
  position: Point;
  radius: number;
}

export interface ObservedSquadView extends SquadState {
  visibility: 'OWN' | 'VISIBLE_ENEMY';
}

export interface ObjectiveObservationView {
  observerFaction: ControlFaction;
  tick: number;
  halfStatus: HalfStatus;
  objectives: readonly PublicObjectiveView[];
  squads: readonly ObservedSquadView[];
}

