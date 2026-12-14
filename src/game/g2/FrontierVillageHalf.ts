import type { ControlSimulationFixture } from '../g1/VillageControlFixture';
import { isGroundPointWalkable, pointInPolygon } from '../g1/groundNavigation';
import { G1_ACTIVE_ROLES, G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import type { ActorBinding, ControlFaction, GameplayRole, Point, SquadState } from '../g1/types';
import {
  FRONTIER_VILLAGE_MAP,
  RALLY_IDS,
  getRallyPairPolicy,
  isInsideVillageDefenseArea,
  pointDistance,
} from './FrontierVillageMap';
import type {
  DefenderPlacementDecision,
  DefenderPlacementRequest,
  DeploymentDecision,
  DeploymentRequest,
  FrontierVillageHalfConfig,
  MapGameplayDefinition,
  RallyId,
  RallyIdentity,
  RallyPairPolicy,
  RallyRuntimeState,
} from './types';

const FIXED_STEP_SECONDS = 0.05;

export interface FrontierVillageFixtureSetup {
  attackerDeployments?: readonly DeploymentRequest[];
  defenderPlacements?: readonly DefenderPlacementRequest[];
  actors?: readonly ActorBinding[];
  fixtureId?: string;
  fixtureLabel?: string;
}

export interface FrontierVillageHalfDefinition {
  readonly mapDefinition: Readonly<MapGameplayDefinition>;
  readonly config: Readonly<FrontierVillageHalfConfig>;
  readonly pairPolicy: RallyPairPolicy;
  readonly rallies: readonly RallyRuntimeState[];
  readonly controlFixture: ControlSimulationFixture;
  readonly deploymentDecisions: readonly DeploymentDecision[];
  readonly defenderPlacementDecisions: readonly DefenderPlacementDecision[];
  readonly orientationSignature: string;
}

export function createFrontierVillageHalf(
  config: FrontierVillageHalfConfig,
  setup: FrontierVillageFixtureSetup = {},
  mapDefinition: Readonly<MapGameplayDefinition> = FRONTIER_VILLAGE_MAP,
): FrontierVillageHalfDefinition {
  validateHalfConfig(config);
  const frozenConfig = Object.freeze({ ...config });
  const pairPolicy = getRallyPairPolicy(config.primaryRally, config.secondaryRally);
  const rallyStates = RALLY_IDS.map((id): RallyRuntimeState => ({
    id,
    active: id === config.primaryRally || id === config.secondaryRally,
    identity: getRallyIdentity(config, id),
  }));

  const attackerDeployments = setup.attackerDeployments ?? defaultAttackerDeployments(config, mapDefinition);
  const defenderPlacements = setup.defenderPlacements ?? defaultDefenderPlacements(config, mapDefinition);
  const deploymentDecisions = attackerDeployments.map((request) => validateRallyDeployment(config, request, mapDefinition));
  const defenderPlacementDecisions = defenderPlacements
    .map((request) => validateDefenderInitialPlacement(config, request, mapDefinition));
  const initialSquads: SquadState[] = [];

  attackerDeployments.forEach((request, index) => {
    const decision = deploymentDecisions[index];
    if (!decision.accepted) return;
    const rally = mapDefinition.rallies[request.rallyId];
    const position = request.position ?? rally.deploymentZone.center;
    initialSquads.push(createSquad(
      request.squadId,
      request.faction,
      request.role,
      position,
      rally.anchor,
    ));
  });

  defenderPlacements.forEach((request, index) => {
    if (!defenderPlacementDecisions[index].accepted) return;
    initialSquads.push(createSquad(
      request.squadId,
      request.faction,
      request.role,
      request.position,
      request.rally ?? mapDefinition.objectives.COMMAND.position,
    ));
  });

  const controlFixture: ControlSimulationFixture = {
    id: setup.fixtureId ?? 'MAP01_FRONTIER_VILLAGE_G2_FIXTURE',
    label: setup.fixtureLabel ?? 'G2 DEBUG PRESENTATION',
    fixedStepSeconds: FIXED_STEP_SECONDS,
    map: mapDefinition.groundNavigation,
    actors: setup.actors ?? [
      { actorId: 'local-player', faction: 'BLUE' },
      { actorId: 'ai-static-test-controller', faction: 'RED' },
    ],
    commandPointConfig: {
      BLUE: { initial: 5, max: 10 },
      RED: { initial: 5, max: 10 },
    },
    initialSquads,
  };

  return Object.freeze({
    mapDefinition,
    config: frozenConfig,
    pairPolicy,
    rallies: Object.freeze(rallyStates.map((rally) => Object.freeze({ ...rally }))),
    controlFixture,
    deploymentDecisions: Object.freeze(deploymentDecisions.map((decision) => Object.freeze({ ...decision }))),
    defenderPlacementDecisions: Object.freeze(defenderPlacementDecisions.map((decision) => Object.freeze({ ...decision }))),
    orientationSignature: mapOrientationSignature(mapDefinition),
  });
}

export function getRallyIdentity(config: FrontierVillageHalfConfig, rallyId: RallyId): RallyIdentity {
  if (rallyId === config.primaryRally) return 'PRIMARY_RALLY';
  if (rallyId === config.secondaryRally) return 'SECONDARY_RALLY';
  return 'INACTIVE_RALLY';
}

export function validateRallyDeployment(
  config: FrontierVillageHalfConfig,
  request: DeploymentRequest,
  mapDefinition: Readonly<MapGameplayDefinition> = FRONTIER_VILLAGE_MAP,
): DeploymentDecision {
  const identity = getRallyIdentity(config, request.rallyId);
  if (request.faction !== config.attackerFaction) {
    return { accepted: false, reasonCode: 'WRONG_FACTION', rallyId: request.rallyId, rallyIdentity: identity };
  }
  if (!G1_ACTIVE_ROLES.includes(request.role)) {
    return { accepted: false, reasonCode: 'INVALID_ROLE', rallyId: request.rallyId, rallyIdentity: identity };
  }
  if (identity === 'INACTIVE_RALLY') {
    return { accepted: false, reasonCode: 'INACTIVE_RALLY', rallyId: request.rallyId, rallyIdentity: identity };
  }
  const zone = mapDefinition.rallies[request.rallyId].deploymentZone;
  const position = request.position ?? zone.center;
  if (pointDistance(position, zone.center) > zone.radius) {
    return { accepted: false, reasonCode: 'OUTSIDE_DEPLOYMENT_ZONE', rallyId: request.rallyId, rallyIdentity: identity };
  }
  if (!isGroundPointWalkable(
    mapDefinition.groundNavigation,
    position,
    G1_ROLE_DEFINITIONS[request.role].radius,
  )) {
    return { accepted: false, reasonCode: 'OUTSIDE_DEPLOYMENT_ZONE', rallyId: request.rallyId, rallyIdentity: identity };
  }
  return { accepted: true, reasonCode: 'OK', rallyId: request.rallyId, rallyIdentity: identity };
}

export function validateDefenderInitialPlacement(
  config: FrontierVillageHalfConfig,
  request: DefenderPlacementRequest,
  mapDefinition: Readonly<MapGameplayDefinition> = FRONTIER_VILLAGE_MAP,
): DefenderPlacementDecision {
  if (request.faction !== config.defenderFaction) return { accepted: false, reasonCode: 'WRONG_FACTION' };
  if (RALLY_IDS.some((id) => {
    const zone = mapDefinition.rallies[id].protectedZone;
    return pointDistance(request.position, zone.center) <= zone.radius;
  })) return { accepted: false, reasonCode: 'RALLY_PROTECTED_ZONE' };
  if (!isInsideVillageDefenseArea(request.position, mapDefinition)) {
    return { accepted: false, reasonCode: 'OUTSIDE_VILLAGE_DEFENSE_AREA' };
  }
  return { accepted: true, reasonCode: 'OK' };
}

export function mapOrientationSignature(
  mapDefinition: Readonly<MapGameplayDefinition> = FRONTIER_VILLAGE_MAP,
): string {
  return RALLY_IDS.map((id) => {
    const point = mapDefinition.rallies[id].anchor;
    return `${id}:${point.x},${point.y}`;
  }).join('|');
}

function validateHalfConfig(config: FrontierVillageHalfConfig): void {
  if (config.attackerFaction === config.defenderFaction) {
    throw new RangeError('Attacker and defender factions must be different.');
  }
  if (config.primaryRally === config.secondaryRally) {
    throw new RangeError('Primary and secondary Rally must be different.');
  }
}

function defaultAttackerDeployments(
  config: FrontierVillageHalfConfig,
  mapDefinition: Readonly<MapGameplayDefinition>,
): DeploymentRequest[] {
  const primary = mapDefinition.rallies[config.primaryRally].deploymentZone.center;
  const secondary = mapDefinition.rallies[config.secondaryRally].deploymentZone.center;
  return [
    { squadId: `${config.attackerFaction.toLowerCase()}-infantry-primary`, faction: config.attackerFaction, role: 'infantry', rallyId: config.primaryRally, position: offset(primary, -18, -8) },
    { squadId: `${config.attackerFaction.toLowerCase()}-spearman-primary`, faction: config.attackerFaction, role: 'spearman', rallyId: config.primaryRally, position: offset(primary, 18, 12) },
    { squadId: `${config.attackerFaction.toLowerCase()}-archer-secondary`, faction: config.attackerFaction, role: 'archer', rallyId: config.secondaryRally, position: offset(secondary, -16, -10) },
    { squadId: `${config.attackerFaction.toLowerCase()}-shield-secondary`, faction: config.attackerFaction, role: 'shield', rallyId: config.secondaryRally, position: offset(secondary, 18, 12) },
  ];
}

function defaultDefenderPlacements(
  config: FrontierVillageHalfConfig,
  mapDefinition: Readonly<MapGameplayDefinition>,
): DefenderPlacementRequest[] {
  const faction = config.defenderFaction;
  const anchors = mapDefinition.defense.garrisonAnchors;
  return [
    { squadId: `${faction.toLowerCase()}-infantry-barracks`, faction, role: 'infantry', position: anchors.barracks },
    { squadId: `${faction.toLowerCase()}-archer-workshop`, faction, role: 'archer', position: anchors.workshop },
    { squadId: `${faction.toLowerCase()}-shield-command`, faction, role: 'shield', position: anchors.commandShield },
    { squadId: `${faction.toLowerCase()}-spearman-granary`, faction, role: 'spearman', position: anchors.granary },
  ];
}

function createSquad(
  squadId: string,
  faction: ControlFaction,
  role: GameplayRole,
  position: Point,
  rally: Point,
): SquadState {
  const definition = G1_ROLE_DEFINITIONS[role];
  return {
    squadId,
    memberIds: Array.from({ length: definition.maxMembers }, (_, index) => `${squadId}-member-${index + 1}`),
    faction,
    role,
    alive: true,
    hp: definition.maxHp,
    maxHp: definition.maxHp,
    position: { ...position },
    order: 'IDLE',
    path: [],
    target: null,
    holdAnchor: null,
    rally: { ...rally },
    cooldown: 0,
  };
}

function offset(point: Point, x: number, y: number): Point {
  return { x: point.x + x, y: point.y + y };
}

export function isPointInsidePlayableArea(
  point: Point,
  mapDefinition: Readonly<MapGameplayDefinition> = FRONTIER_VILLAGE_MAP,
): boolean {
  return pointInPolygon(point, mapDefinition.groundNavigation.playableArea);
}

