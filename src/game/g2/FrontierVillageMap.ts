import { findGroundPath, pointInPolygon } from '../g1/groundNavigation';
import no328RushRiverDefinition from '../../../config/maps/MAP01_FRONTIER_VILLAGE_NO328_RUSH_RIVER_V1.json';
import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import type { Point } from '../g1/types';
import type {
  FrontierVillageMapDefinition,
  MapGameplayDefinition,
  ObjectiveId,
  RallyId,
  RallyPairPolicy,
} from './types';
import {
  MAP_GAMEPLAY_DEFINITION_SCHEMA_VERSION,
  MapGameplayDefinitionRegistry,
  computeMapGameplayContentHash,
} from './MapGameplayDefinition';

export const LEGACY_FRONTIER_VILLAGE_LAYOUT_ID = 'CENTRAL_VILLAGE_FOUR_RALLY_DECISION';
export const NO328_RUSH_RIVER_LAYOUT_ID = 'NO328_RUSH_RIVER_V1';

export const RALLY_IDS: readonly RallyId[] = [
  'NORTH_RALLY',
  'EAST_RALLY',
  'SOUTH_RALLY',
  'WEST_RALLY',
];

export const OBJECTIVE_IDS: readonly ObjectiveId[] = [
  'COMMAND',
  'BARRACKS',
  'WORKSHOP',
  'GRANARY',
];

const rectangle = (left: number, top: number, right: number, bottom: number): Point[] => [
  { x: left, y: top },
  { x: right, y: top },
  { x: right, y: bottom },
  { x: left, y: bottom },
];

const rallies: FrontierVillageMapDefinition['rallies'] = {
  NORTH_RALLY: {
    id: 'NORTH_RALLY',
    label: 'North Rally',
    anchor: { x: 500, y: 55 },
    deploymentZone: { center: { x: 500, y: 85 }, radius: 58 },
    protectedZone: { center: { x: 515, y: 108 }, radius: 108 },
    localVisionRadius: 132,
    approachWaypoints: [{ x: 540, y: 285 }, { x: 825, y: 285 }],
    initialObjectiveId: 'BARRACKS',
  },
  EAST_RALLY: {
    id: 'EAST_RALLY',
    label: 'East Rally',
    anchor: { x: 1280, y: 420 },
    deploymentZone: { center: { x: 1270, y: 420 }, radius: 62 },
    protectedZone: { center: { x: 1290, y: 430 }, radius: 112 },
    localVisionRadius: 132,
    approachWaypoints: [{ x: 1090, y: 460 }, { x: 1090, y: 680 }],
    initialObjectiveId: 'WORKSHOP',
  },
  SOUTH_RALLY: {
    id: 'SOUTH_RALLY',
    label: 'South Rally',
    anchor: { x: 770, y: 1020 },
    deploymentZone: { center: { x: 770, y: 1000 }, radius: 58 },
    protectedZone: { center: { x: 775, y: 968 }, radius: 112 },
    localVisionRadius: 132,
    approachWaypoints: [{ x: 640, y: 800 }, { x: 850, y: 800 }],
    initialObjectiveId: 'GRANARY',
  },
  WEST_RALLY: {
    id: 'WEST_RALLY',
    label: 'West Rally',
    anchor: { x: 250, y: 600 },
    deploymentZone: { center: { x: 250, y: 600 }, radius: 60 },
    protectedZone: { center: { x: 235, y: 600 }, radius: 116 },
    localVisionRadius: 132,
    approachWaypoints: [{ x: 410, y: 430 }, { x: 410, y: 620 }],
    initialObjectiveId: 'GRANARY',
  },
};

const objectives: FrontierVillageMapDefinition['objectives'] = {
  COMMAND: {
    id: 'COMMAND',
    label: 'Command',
    kind: 'PRIMARY',
    position: { x: 755, y: 505 },
    radius: 72,
    captureSeconds: 10,
  },
  BARRACKS: {
    id: 'BARRACKS',
    label: 'Barracks',
    kind: 'SECONDARY',
    position: { x: 630, y: 320 },
    radius: 60,
    captureSeconds: 8,
  },
  WORKSHOP: {
    id: 'WORKSHOP',
    label: 'Workshop',
    kind: 'SECONDARY',
    position: { x: 950, y: 520 },
    radius: 60,
    captureSeconds: 8,
  },
  GRANARY: {
    id: 'GRANARY',
    label: 'Granary',
    kind: 'SECONDARY',
    position: { x: 620, y: 680 },
    radius: 60,
    captureSeconds: 8,
  },
};

const LEGACY_FRONTIER_VILLAGE_MAP: FrontierVillageMapDefinition = {
  schemaVersion: MAP_GAMEPLAY_DEFINITION_SCHEMA_VERSION,
  mapId: 'MAP01_FRONTIER_VILLAGE',
  layoutId: LEGACY_FRONTIER_VILLAGE_LAYOUT_ID,
  layoutVersion: '1.0.0',
  contentHash: 'sha256:pending',
  orientationKey: 'FIXED_WORLD_NORTH',
  world: { width: 1500, height: 1080 },
  coordinateMapping: {
    gameplayOrigin: { x: 750, y: 540 },
    worldOrigin: { x: 0, y: 0, z: 0 },
    gameXWorldAxis: { x: 1, y: 0, z: 0 },
    gameYWorldAxis: { x: 0, y: 0, z: -1 },
    worldUnitsPerGameplayUnit: 0.035,
    north: 'NEGATIVE_GAME_Y',
  },
  cameraBounds: {
    minX: 40,
    maxX: 1460,
    minY: 22,
    maxY: 1050,
    defaultFocus: { x: 755, y: 505 },
    overviewFocus: { x: 750, y: 540 },
  },
  groundNavigation: {
    bounds: { width: 1500, height: 1080 },
    playableArea: [
      { x: 40, y: 70 }, { x: 170, y: 35 }, { x: 510, y: 22 }, { x: 890, y: 30 },
      { x: 1320, y: 42 }, { x: 1450, y: 125 }, { x: 1460, y: 460 }, { x: 1440, y: 800 },
      { x: 1320, y: 1025 }, { x: 980, y: 1050 }, { x: 650, y: 1045 }, { x: 260, y: 1035 },
      { x: 55, y: 930 }, { x: 30, y: 600 },
    ],
    gridSize: 20,
    obstacles: [
      { id: 'north-palisade-west', points: rectangle(385, 255, 510, 273) },
      { id: 'north-palisade-east', points: rectangle(865, 255, 1010, 273) },
      { id: 'east-palisade-north', points: rectangle(1110, 285, 1128, 410) },
      { id: 'east-palisade-middle', points: rectangle(1110, 510, 1128, 620) },
      { id: 'east-palisade-south', points: rectangle(1110, 730, 1128, 800) },
      { id: 'south-palisade-west', points: rectangle(430, 820, 570, 838) },
      { id: 'south-palisade-middle', points: rectangle(700, 820, 790, 838) },
      { id: 'south-palisade-east', points: rectangle(900, 820, 1040, 838) },
      { id: 'west-palisade-north', points: rectangle(365, 300, 383, 400) },
      { id: 'west-palisade-middle', points: rectangle(365, 500, 383, 570) },
      { id: 'west-palisade-south', points: rectangle(365, 660, 383, 785) },
      { id: 'north-store', points: rectangle(565, 205, 635, 270) },
      { id: 'north-longhouse', points: rectangle(690, 165, 770, 250) },
      { id: 'east-store', points: rectangle(1000, 430, 1050, 470) },
      { id: 'barracks-building', points: rectangle(530, 300, 600, 405) },
      { id: 'north-west-house', points: rectangle(450, 455, 535, 535) },
      { id: 'north-east-house', points: rectangle(790, 300, 880, 395) },
      { id: 'workshop-building', points: rectangle(980, 550, 1065, 635) },
      { id: 'command-hall', points: rectangle(720, 550, 790, 600) },
      { id: 'south-west-house', points: rectangle(430, 710, 520, 780) },
      { id: 'granary-building', points: rectangle(535, 700, 605, 775) },
      { id: 'south-east-stable', points: rectangle(810, 650, 905, 750) },
    ],
  },
  villageDefenseArea: [
    { x: 390, y: 275 }, { x: 760, y: 250 }, { x: 1095, y: 300 }, { x: 1110, y: 790 },
    { x: 900, y: 815 }, { x: 420, y: 805 }, { x: 385, y: 650 }, { x: 390, y: 420 },
  ],
  rallies,
  objectives,
  defense: {
    garrisonAnchors: {
      commandShield: { x: 835, y: 505 },
      commandArcher: { x: 755, y: 420 },
      barracks: { x: 700, y: 320 },
      workshop: { x: 950, y: 450 },
      granary: { x: 620, y: 615 },
      reserveInfantry: { x: 820, y: 625 },
      reserveSpearman: { x: 860, y: 625 },
    },
    reserveAnchor: { x: 840, y: 625 },
    supplyArea: { center: { x: 930, y: 625 }, radius: 24 },
    reinforcementSpawnPoints: [
      { x: 930, y: 625 },
      { x: 918, y: 613 },
      { x: 942, y: 613 },
      { x: 918, y: 637 },
      { x: 942, y: 637 },
    ],
    commandDefenseAnchor: { x: 755, y: 505 },
  },
};

LEGACY_FRONTIER_VILLAGE_MAP.contentHash = computeMapGameplayContentHash(
  LEGACY_FRONTIER_VILLAGE_MAP,
);

export const MAP_GAMEPLAY_DEFINITION_REGISTRY = new MapGameplayDefinitionRegistry();

export const FRONTIER_VILLAGE_MAP = MAP_GAMEPLAY_DEFINITION_REGISTRY.register(
  LEGACY_FRONTIER_VILLAGE_MAP,
);

export const NO328_RUSH_RIVER_MAP = MAP_GAMEPLAY_DEFINITION_REGISTRY.register(
  no328RushRiverDefinition as unknown as Readonly<MapGameplayDefinition>,
);

export function registerMapGameplayDefinition(
  definition: Readonly<MapGameplayDefinition>,
): Readonly<MapGameplayDefinition> {
  return MAP_GAMEPLAY_DEFINITION_REGISTRY.register(definition);
}

export function getMapGameplayDefinition(
  layoutId = LEGACY_FRONTIER_VILLAGE_LAYOUT_ID,
): Readonly<MapGameplayDefinition> {
  return MAP_GAMEPLAY_DEFINITION_REGISTRY.get(layoutId);
}

export function getRallyPairPolicy(primary: RallyId, secondary: RallyId): RallyPairPolicy {
  if (primary === secondary) throw new RangeError('Primary and secondary Rally must be different.');
  const opposite = (primary === 'NORTH_RALLY' && secondary === 'SOUTH_RALLY')
    || (primary === 'SOUTH_RALLY' && secondary === 'NORTH_RALLY')
    || (primary === 'EAST_RALLY' && secondary === 'WEST_RALLY')
    || (primary === 'WEST_RALLY' && secondary === 'EAST_RALLY');
  return opposite ? 'OPPOSITE_PRODUCT_DEFERRED' : 'ADJACENT_APPROVED';
}

export function pathDistance(points: readonly Point[], start: Point): number {
  let total = 0;
  let cursor = start;
  for (const point of points) {
    total += Math.hypot(point.x - cursor.x, point.y - cursor.y);
    cursor = point;
  }
  return total;
}

export function measureInfantryRoute(
  from: Point,
  to: Point,
  mapDefinition: Readonly<MapGameplayDefinition> = FRONTIER_VILLAGE_MAP,
): { distance: number; seconds: number; path: Point[] } {
  const path = findGroundPath(
    mapDefinition.groundNavigation,
    from,
    to,
    G1_ROLE_DEFINITIONS.infantry.radius,
  );
  const distance = pathDistance(path, from);
  return { distance, seconds: distance / G1_ROLE_DEFINITIONS.infantry.moveSpeed, path };
}

export function isInsideVillageDefenseArea(
  point: Point,
  mapDefinition: Readonly<MapGameplayDefinition> = FRONTIER_VILLAGE_MAP,
): boolean {
  return pointInPolygon(point, mapDefinition.villageDefenseArea);
}

export function pointDistance(left: Point, right: Point): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

