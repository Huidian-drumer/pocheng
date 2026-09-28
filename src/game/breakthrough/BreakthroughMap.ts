import breakthroughBindingJson from '../../../config/maps/NO328_CORE_VISIBLE_STATION_LIVENESS_FIX_V1.json';
import { isGroundPointWalkable, type GroundNavigationMap } from '../g1/groundNavigation';
import type { Point } from '../g1/types';
import { NO328_RUSH_RIVER_MAP } from '../g2/FrontierVillageMap';
import { computeMapGameplayContentHash } from '../g2/MapGameplayDefinition';
import type { MapGameplayDefinition } from '../g2/types';
import {
  BREAKTHROUGH_MODE_ID,
  type BreakthroughAnchorId,
  type BreakthroughDeploymentZoneId,
  type BreakthroughMapBindingDefinition,
  type BreakthroughRuntimeMap,
  type BreakthroughStructureId,
} from './types';

const DEPLOYMENT_IDS: readonly BreakthroughDeploymentZoneId[] = ['DEPLOY_MAIN', 'DEPLOY_FLANK'];
const STRUCTURE_IDS: readonly BreakthroughStructureId[] = ['TOWER_01', 'CORE_01'];
const ANCHOR_IDS: readonly BreakthroughAnchorId[] = ['GARRISON_FRONT', 'GARRISON_CORE', 'RESERVE_ANCHOR'];
const MAX_SQUAD_CLEARANCE = 13;

export function validateBreakthroughMapBinding(
  candidate: Readonly<BreakthroughMapBindingDefinition>,
  navigationAuthority: Readonly<MapGameplayDefinition> = NO328_RUSH_RIVER_MAP,
): Readonly<BreakthroughRuntimeMap> {
  const binding = structuredClone(candidate) as BreakthroughMapBindingDefinition;
  if (binding.schemaVersion !== 1) throw new RangeError('Breakthrough map schemaVersion must be 1.');
  if (binding.modeId !== BREAKTHROUGH_MODE_ID || binding.layoutId !== BREAKTHROUGH_MODE_ID) {
    throw new RangeError('Breakthrough map modeId/layoutId mismatch.');
  }
  if (binding.mapId !== 'MAP01_FRONTIER_VILLAGE') throw new RangeError('Breakthrough mapId mismatch.');
  requireText(binding.mapLayoutVersion, 'mapLayoutVersion');
  requireText(binding.sceneBinding.scenePath, 'sceneBinding.scenePath');
  requireText(binding.sceneBinding.environmentRootPath, 'sceneBinding.environmentRootPath');
  if (!/^sha256:[0-9a-f]{64}$/.test(binding.contentHash)) {
    throw new RangeError('Breakthrough contentHash must be a canonical SHA256.');
  }
  const computedHash = computeMapGameplayContentHash(
    binding as unknown as Readonly<MapGameplayDefinition>,
  );
  if (binding.contentHash !== computedHash) {
    throw new RangeError(`Breakthrough contentHash mismatch: expected ${computedHash}.`);
  }
  if (binding.navigationSource.layoutId !== navigationAuthority.layoutId
    || binding.navigationSource.contentHash !== navigationAuthority.contentHash) {
    throw new RangeError('Breakthrough navigation authority handshake failed.');
  }
  if (binding.world.width !== navigationAuthority.world.width
    || binding.world.height !== navigationAuthority.world.height) {
    throw new RangeError('Breakthrough world bounds must match its navigation authority.');
  }
  if (JSON.stringify(binding.coordinateMapping) !== JSON.stringify(navigationAuthority.coordinateMapping)) {
    throw new RangeError('Breakthrough coordinate mapping must match its navigation authority.');
  }

  const navigation: GroundNavigationMap = {
    bounds: { ...navigationAuthority.groundNavigation.bounds },
    playableArea: navigationAuthority.groundNavigation.playableArea.map(clonePoint),
    gridSize: navigationAuthority.groundNavigation.gridSize,
    obstacles: [
      ...navigationAuthority.groundNavigation.obstacles.map((obstacle) => ({
        id: obstacle.id,
        points: obstacle.points.map(clonePoint),
      })),
      ...binding.additionalNavigationObstacles.map((obstacle) => ({
        id: obstacle.id,
        points: obstacle.points.map(clonePoint),
      })),
    ],
  };
  const obstacleIds = new Set<string>();
  for (const obstacle of navigation.obstacles) {
    requireText(obstacle.id, 'navigation obstacle id');
    if (obstacleIds.has(obstacle.id)) throw new RangeError(`Duplicate breakthrough obstacle id: ${obstacle.id}.`);
    obstacleIds.add(obstacle.id);
    requirePolygon(obstacle.points, `obstacle ${obstacle.id}`);
  }
  for (const id of binding.lineOfSightBlockerIds) {
    if (!obstacleIds.has(id)) throw new RangeError(`Unknown line-of-sight blocker id: ${id}.`);
  }

  for (const id of DEPLOYMENT_IDS) {
    const zone = binding.deploymentZones[id];
    if (!zone || zone.id !== id) throw new RangeError(`Missing deployment zone ${id}.`);
    requireText(zone.sceneObjectPath, `deploymentZones.${id}.sceneObjectPath`);
    requirePositive(zone.radius, `deploymentZones.${id}.radius`);
    requireWalkable(navigation, zone.center, MAX_SQUAD_CLEARANCE, `deploymentZones.${id}.center`);
  }
  for (const id of STRUCTURE_IDS) {
    const structure = binding.structures[id];
    if (!structure || structure.id !== id) throw new RangeError(`Missing structure ${id}.`);
    requireText(structure.sceneObjectPath, `structures.${id}.sceneObjectPath`);
    requirePolygon(structure.footprint, `structures.${id}.footprint`);
    if (structure.attackStations.length === 0) throw new RangeError(`${id} requires attack stations.`);
    structure.attackStations.forEach((station, index) => {
      requireWalkable(navigation, station, MAX_SQUAD_CLEARANCE, `${id}.attackStations[${index}]`);
    });
  }
  for (const id of ANCHOR_IDS) {
    requireWalkable(navigation, binding.defenderAnchors[id], MAX_SQUAD_CLEARANCE, `defenderAnchors.${id}`);
  }
  for (const [id, points] of Object.entries(binding.approaches)) {
    if (points.length < 2) throw new RangeError(`${id} requires at least two approach points.`);
    points.forEach((point, index) => requireWalkable(navigation, point, 0, `${id}[${index}]`));
  }

  return deepFreeze({ binding, navigation });
}

export const NO328_BREAKTHROUGH_MAP = validateBreakthroughMapBinding(
  breakthroughBindingJson as unknown as Readonly<BreakthroughMapBindingDefinition>,
);

function requireWalkable(
  map: Readonly<GroundNavigationMap>,
  point: Readonly<Point>,
  clearance: number,
  path: string,
): void {
  requirePoint(point, path);
  if (!isGroundPointWalkable(map, point, clearance)) {
    throw new RangeError(`${path} is not walkable with clearance ${clearance}.`);
  }
}

function requirePolygon(points: readonly Readonly<Point>[], path: string): void {
  if (points.length < 3) throw new RangeError(`${path} must contain at least three points.`);
  points.forEach((point, index) => requirePoint(point, `${path}[${index}]`));
}

function requirePoint(point: Readonly<Point>, path: string): void {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new RangeError(`${path} must contain finite x/y coordinates.`);
  }
}

function requireText(value: string, path: string): void {
  if (typeof value !== 'string' || value.trim() === '') throw new RangeError(`${path} must not be empty.`);
}

function requirePositive(value: number, path: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${path} must be finite and positive.`);
}

function clonePoint(point: Readonly<Point>): Point {
  return { x: point.x, y: point.y };
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
