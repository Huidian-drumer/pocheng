import type { ControlSimulationFixture } from '../g1/VillageControlFixture';
import { isGroundPointWalkable } from '../g1/groundNavigation';
import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import type { GameplayRole, Point, SquadState } from '../g1/types';
import { createFrontierVillageHalf } from '../g2/FrontierVillageHalf';
import type { FrontierVillageHalfDefinition } from '../g2/FrontierVillageHalf';
import { FRONTIER_VILLAGE_MAP, RALLY_IDS, pointDistance } from '../g2/FrontierVillageMap';
import type {
  CircularZone,
  DefenderPlacementRequest,
  DeploymentRequest,
  MapGameplayDefinition,
  ObjectiveId,
  RallyId,
} from '../g2/types';
import {
  G3_COMMAND_POINT_RULES,
  G3_DEFAULT_NORTH_WEST_CONFIG,
  type G3FormalHalfConfig,
  validateG3FormalRallyConfig,
} from './G3DefenseConfig';
import type { DefenderSquadPlan } from './types';

export interface G3AttackerRosterEntry {
  squadId: string;
  role: GameplayRole;
  deployment: 'PRIMARY' | 'SECONDARY';
  offset: Point;
}

export interface G3DefenderRosterEntry extends DefenderSquadPlan {
  faction: 'RED';
}

export interface G3DefenseFixture extends Omit<FrontierVillageHalfDefinition, 'config' | 'controlFixture'> {
  readonly config: Readonly<G3FormalHalfConfig>;
  readonly controlFixture: ControlSimulationFixture;
  readonly attackerRoster: readonly G3AttackerRosterEntry[];
  readonly defenderRoster: readonly G3DefenderRosterEntry[];
  readonly reserveAnchor: Point;
  readonly supplyArea: CircularZone;
  readonly reinforcementSpawnPoints: readonly Point[];
}

export type G3AttackerDeploymentRallies = Readonly<Partial<Record<string, RallyId>>>;

export interface G3DefenseFixtureOptions {
  /** Opt-in prototype path. The established RTS runtime continues to start with all attackers. */
  deferAttackerDeployment?: boolean;
  mapDefinition?: Readonly<MapGameplayDefinition>;
}

export const G3_DEFENSE_ANCHORS = FRONTIER_VILLAGE_MAP.defense.garrisonAnchors;

export const G3_RESERVE_ANCHOR: Readonly<Point> = FRONTIER_VILLAGE_MAP.defense.reserveAnchor;

export const G3_SUPPLY_AREA: Readonly<CircularZone> = FRONTIER_VILLAGE_MAP.defense.supplyArea;

export const G3_REINFORCEMENT_SPAWN_POINTS = FRONTIER_VILLAGE_MAP.defense.reinforcementSpawnPoints;

export const G3_ATTACKER_ROSTER: readonly G3AttackerRosterEntry[] = Object.freeze([
  Object.freeze({ squadId: 'blue-infantry-primary-1', role: 'infantry', deployment: 'PRIMARY', offset: { x: -24, y: -14 } }),
  Object.freeze({ squadId: 'blue-spearman-primary', role: 'spearman', deployment: 'PRIMARY', offset: { x: 0, y: 18 } }),
  Object.freeze({ squadId: 'blue-archer-primary', role: 'archer', deployment: 'PRIMARY', offset: { x: 24, y: -12 } }),
  Object.freeze({ squadId: 'blue-infantry-secondary-2', role: 'infantry', deployment: 'SECONDARY', offset: { x: -24, y: -14 } }),
  Object.freeze({ squadId: 'blue-archer-secondary', role: 'archer', deployment: 'SECONDARY', offset: { x: 0, y: 18 } }),
  Object.freeze({ squadId: 'blue-shield-secondary', role: 'shield', deployment: 'SECONDARY', offset: { x: 24, y: -12 } }),
]);

export const G3_DEFENDER_ROSTER = createDefenderRoster(FRONTIER_VILLAGE_MAP);

export function createG3DefenseFixture(
  requestedConfig: G3FormalHalfConfig = G3_DEFAULT_NORTH_WEST_CONFIG,
  attackerDeploymentRallies: G3AttackerDeploymentRallies = {},
  options: Readonly<G3DefenseFixtureOptions> = {},
): G3DefenseFixture {
  const config = validateG3FormalRallyConfig(requestedConfig);
  const mapDefinition = options.mapDefinition ?? FRONTIER_VILLAGE_MAP;
  const defenderRoster = createDefenderRoster(mapDefinition);
  validateG3FixtureAnchors(mapDefinition, defenderRoster);
  const attackerDeployments = options.deferAttackerDeployment
    ? []
    : createAttackerDeployments(config, attackerDeploymentRallies, mapDefinition);
  const defenderPlacements = createDefenderPlacements(defenderRoster);
  const base = createFrontierVillageHalf(config, { attackerDeployments, defenderPlacements }, mapDefinition);
  const planBySquadId = new Map(defenderRoster.map((plan) => [plan.squadId, plan]));
  const initialSquads = base.controlFixture.initialSquads.map((squad): SquadState => {
    const plan = planBySquadId.get(squad.squadId);
    if (!plan) return cloneSquad(squad);
    return cloneSquad({ ...squad, rally: plan.defenseAnchor });
  });
  const controlFixture: ControlSimulationFixture = Object.freeze({
    ...base.controlFixture,
    id: 'MAP01_FRONTIER_VILLAGE_G3_AI_DEFENSE_FIXTURE',
    label: 'G3 AI DEFENSE V0 DEBUG',
    actors: Object.freeze([
      { actorId: 'local-player', faction: 'BLUE' as const },
      { actorId: 'ai-defense-v0', faction: 'RED' as const },
    ]),
    commandPointConfig: Object.freeze({
      BLUE: Object.freeze({ initial: G3_COMMAND_POINT_RULES.initial, max: G3_COMMAND_POINT_RULES.maximum }),
      RED: Object.freeze({ initial: G3_COMMAND_POINT_RULES.initial, max: G3_COMMAND_POINT_RULES.maximum }),
    }),
    initialSquads: Object.freeze(initialSquads),
  });

  return Object.freeze({
    ...base,
    config,
    controlFixture,
    attackerRoster: G3_ATTACKER_ROSTER,
    defenderRoster,
    reserveAnchor: mapDefinition.defense.reserveAnchor,
    supplyArea: mapDefinition.defense.supplyArea,
    reinforcementSpawnPoints: mapDefinition.defense.reinforcementSpawnPoints,
  });
}

/** Throws at fixture construction time if a product anchor drifts into illegal topology. */
export function validateG3FixtureAnchors(
  mapDefinition: Readonly<MapGameplayDefinition> = FRONTIER_VILLAGE_MAP,
  defenderRoster: readonly G3DefenderRosterEntry[] = createDefenderRoster(mapDefinition),
): true {
  for (const plan of defenderRoster) {
    assertWalkable(plan.defenseAnchor, plan.role, `${plan.squadId} defense anchor`, mapDefinition);
    assertOutsideRallyProtection(plan.defenseAnchor, `${plan.squadId} defense anchor`, mapDefinition);
    if (pointDistance(plan.defenseAnchor, mapDefinition.objectives[plan.homeObjectiveId].position) < 1) {
      throw new RangeError(`${plan.squadId} defense anchor must not equal the objective center.`);
    }
  }
  assertOutsideCommandCapture(mapDefinition.defense.reserveAnchor, 'Central reserve anchor', mapDefinition);
  assertOutsideRallyProtection(mapDefinition.defense.reserveAnchor, 'Central reserve anchor', mapDefinition);
  for (const spawn of mapDefinition.defense.reinforcementSpawnPoints) {
    assertWalkable(spawn, 'shield', 'Reinforcement spawn point', mapDefinition);
    assertOutsideCommandCapture(spawn, 'Reinforcement spawn point', mapDefinition);
    assertOutsideRallyProtection(spawn, 'Reinforcement spawn point', mapDefinition);
    if (pointDistance(spawn, mapDefinition.defense.supplyArea.center) > mapDefinition.defense.supplyArea.radius) {
      throw new RangeError('A reinforcement spawn point is outside the supply area.');
    }
  }
  return true;
}

const G3_DEPLOYMENT_SLOT_OFFSETS: readonly Point[] = Object.freeze([
  Object.freeze({ x: -24, y: -14 }),
  Object.freeze({ x: 0, y: 18 }),
  Object.freeze({ x: 24, y: -12 }),
  Object.freeze({ x: -34, y: 12 }),
  Object.freeze({ x: 34, y: 12 }),
  Object.freeze({ x: 0, y: -28 }),
]);

function createAttackerDeployments(
  config: G3FormalHalfConfig,
  overrides: G3AttackerDeploymentRallies,
  mapDefinition: Readonly<MapGameplayDefinition>,
): DeploymentRequest[] {
  const active = new Set<RallyId>([config.primaryRally, config.secondaryRally]);
  const knownSquads = new Set(G3_ATTACKER_ROSTER.map((entry) => entry.squadId));
  for (const [squadId, rallyId] of Object.entries(overrides)) {
    if (!knownSquads.has(squadId)) throw new RangeError(`Unknown G3 attacker squad deployment: ${squadId}`);
    if (rallyId && !active.has(rallyId)) throw new RangeError(`G3 attacker deployment must use an active Rally: ${rallyId}`);
  }
  const usedSlots = new Map<RallyId, number>();
  return G3_ATTACKER_ROSTER.map((entry) => {
    const defaultRally = entry.deployment === 'PRIMARY' ? config.primaryRally : config.secondaryRally;
    const rallyId = overrides[entry.squadId] ?? defaultRally;
    const slot = usedSlots.get(rallyId) ?? 0;
    usedSlots.set(rallyId, slot + 1);
    const offset = G3_DEPLOYMENT_SLOT_OFFSETS[slot];
    if (!offset) throw new RangeError(`Too many attacker squads assigned to ${rallyId}.`);
    const center = mapDefinition.rallies[rallyId].deploymentZone.center;
    return {
      squadId: entry.squadId,
      faction: 'BLUE',
      role: entry.role,
      rallyId,
      position: resolveWalkableDeploymentSlot(center, offset, entry.role, rallyId, mapDefinition),
    };
  });
}

function resolveWalkableDeploymentSlot(
  center: Point,
  offset: Point,
  role: GameplayRole,
  rallyId: RallyId,
  mapDefinition: Readonly<MapGameplayDefinition>,
): Point {
  const clearance = G1_ROLE_DEFINITIONS[role].radius;
  const desired = { x: center.x + offset.x, y: center.y + offset.y };
  if (isGroundPointWalkable(mapDefinition.groundNavigation, desired, clearance)) return desired;

  const firstApproach = mapDefinition.rallies[rallyId].approachWaypoints[0];
  const deltaX = firstApproach.x - center.x;
  const deltaY = firstApproach.y - center.y;
  const length = Math.hypot(deltaX, deltaY);
  const offsetLength = Math.hypot(offset.x, offset.y);
  if (length > 0) {
    const inward = {
      x: center.x + deltaX / length * offsetLength,
      y: center.y + deltaY / length * offsetLength,
    };
    if (isGroundPointWalkable(mapDefinition.groundNavigation, inward, clearance)) return inward;
  }
  if (isGroundPointWalkable(mapDefinition.groundNavigation, center, clearance)) return { ...center };
  throw new RangeError(`${rallyId} has no walkable deployment position for ${role}.`);
}

function createDefenderPlacements(
  defenderRoster: readonly G3DefenderRosterEntry[],
): DefenderPlacementRequest[] {
  return defenderRoster.map((entry) => ({
    squadId: entry.squadId,
    faction: 'RED',
    role: entry.role,
    position: { ...entry.defenseAnchor },
  }));
}

function createDefenderRoster(
  mapDefinition: Readonly<MapGameplayDefinition>,
): readonly G3DefenderRosterEntry[] {
  const anchors = mapDefinition.defense.garrisonAnchors;
  return Object.freeze([
    defender('red-shield-command', 'shield', 'COMMAND', 'COMMAND', anchors.commandShield, false),
    defender('red-archer-command', 'archer', 'COMMAND', 'COMMAND', anchors.commandArcher, false),
    defender('red-infantry-barracks', 'infantry', 'BARRACKS', 'BARRACKS', anchors.barracks, false),
    defender('red-spearman-workshop', 'spearman', 'WORKSHOP', 'WORKSHOP', anchors.workshop, false),
    defender('red-infantry-granary', 'infantry', 'GRANARY', 'GRANARY', anchors.granary, false),
    defender('red-infantry-reserve', 'infantry', 'CENTRAL_RESERVE', 'COMMAND', anchors.reserveInfantry, true),
    defender('red-spearman-reserve', 'spearman', 'CENTRAL_RESERVE', 'COMMAND', anchors.reserveSpearman, true),
  ]);
}

function defender(
  squadId: string,
  role: GameplayRole,
  postId: G3DefenderRosterEntry['postId'],
  homeObjectiveId: ObjectiveId,
  defenseAnchor: Point,
  centralReserve: boolean,
): G3DefenderRosterEntry {
  return Object.freeze({
    squadId,
    faction: 'RED',
    role,
    postId,
    homeObjectiveId,
    defenseAnchor: Object.freeze({ ...defenseAnchor }),
    centralReserve,
  });
}

function assertWalkable(
  point: Point,
  role: GameplayRole,
  label: string,
  mapDefinition: Readonly<MapGameplayDefinition>,
): void {
  const clearance = G1_ROLE_DEFINITIONS[role].radius;
  if (!isGroundPointWalkable(mapDefinition.groundNavigation, point, clearance)) {
    throw new RangeError(`${label} is not walkable with ${role} clearance.`);
  }
}

function assertOutsideCommandCapture(
  point: Point,
  label: string,
  mapDefinition: Readonly<MapGameplayDefinition>,
): void {
  const command = mapDefinition.objectives.COMMAND;
  if (pointDistance(point, command.position) <= command.radius) {
    throw new RangeError(`${label} must remain outside the Command capture radius.`);
  }
}

function assertOutsideRallyProtection(
  point: Point,
  label: string,
  mapDefinition: Readonly<MapGameplayDefinition>,
): void {
  if (RALLY_IDS.some((rallyId) => {
    const zone = mapDefinition.rallies[rallyId].protectedZone;
    return pointDistance(point, zone.center) <= zone.radius;
  })) {
    throw new RangeError(`${label} must remain outside every Rally protected zone.`);
  }
}

function cloneSquad(squad: SquadState): SquadState {
  return {
    ...squad,
    memberIds: [...squad.memberIds],
    position: { ...squad.position },
    path: squad.path.map((point) => ({ ...point })),
    target: squad.target ? { ...squad.target } : null,
    holdAnchor: squad.holdAnchor ? { ...squad.holdAnchor } : null,
    rally: { ...squad.rally },
  };
}

