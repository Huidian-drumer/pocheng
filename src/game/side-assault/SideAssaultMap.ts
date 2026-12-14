import sideAssaultBindingJson from '../../../config/maps/NO328_SIDE_ASSAULT_V1.json';
import {
  findGroundPath,
  isGroundPointWalkable,
  type GroundNavigationMap,
} from '../g1/groundNavigation';
import type { Point } from '../g1/types';
import { NO328_RUSH_RIVER_MAP } from '../g2/FrontierVillageMap';
import { computeMapGameplayContentHash } from '../g2/MapGameplayDefinition';
import type { MapGameplayDefinition } from '../g2/types';
import {
  SIDE_ASSAULT_MAP_LAYOUT_VERSION,
  SIDE_ASSAULT_MODE_ID,
  type SideAssaultAnchorId,
  type SideAssaultMapBindingDefinition,
  type SideAssaultRouteDefinition,
  type SideAssaultRouteId,
  type SideAssaultRuntimeMap,
  type SideAssaultStructureId,
} from './types';

const ROUTE_IDS: readonly SideAssaultRouteId[] = ['MAIN', 'FLANK'];
const STRUCTURE_IDS: readonly SideAssaultStructureId[] = ['TOWER_01', 'CORE_01'];
const ANCHOR_IDS: readonly SideAssaultAnchorId[] = ['GARRISON_FRONT', 'GARRISON_CORE', 'RESERVE_ANCHOR'];
const MAX_SQUAD_CLEARANCE = 13;

export function validateSideAssaultMapBinding(
  candidate: Readonly<SideAssaultMapBindingDefinition>,
  navigationAuthority: Readonly<MapGameplayDefinition> = NO328_RUSH_RIVER_MAP,
): Readonly<SideAssaultRuntimeMap> {
  const binding = structuredClone(candidate) as SideAssaultMapBindingDefinition;
  if (binding.schemaVersion !== 1) throw new RangeError('Side assault map schemaVersion must be 1.');
  if (binding.modeId !== SIDE_ASSAULT_MODE_ID || binding.layoutId !== SIDE_ASSAULT_MODE_ID) {
    throw new RangeError('Side assault map modeId/layoutId mismatch.');
  }
  if (binding.mapLayoutVersion !== SIDE_ASSAULT_MAP_LAYOUT_VERSION) {
    throw new RangeError('Side assault mapLayoutVersion mismatch.');
  }
  if (binding.mapId !== 'MAP01_FRONTIER_VILLAGE') throw new RangeError('Side assault mapId mismatch.');
  requireText(binding.sceneBinding.scenePath, 'sceneBinding.scenePath');
  requireText(binding.sceneBinding.environmentRootPath, 'sceneBinding.environmentRootPath');
  if (!/^sha256:[0-9a-f]{64}$/.test(binding.contentHash)) {
    throw new RangeError('Side assault contentHash must be a canonical SHA256.');
  }
  const computedHash = computeMapGameplayContentHash(
    binding as unknown as Readonly<MapGameplayDefinition>,
  );
  if (binding.contentHash !== computedHash) {
    throw new RangeError(`Side assault contentHash mismatch: expected ${computedHash}.`);
  }
  if (binding.navigationSource.layoutId !== navigationAuthority.layoutId
    || binding.navigationSource.contentHash !== navigationAuthority.contentHash) {
    throw new RangeError('Side assault navigation authority handshake failed.');
  }
  if (binding.world.width !== navigationAuthority.world.width
    || binding.world.height !== navigationAuthority.world.height) {
    throw new RangeError('Side assault world bounds must match its navigation authority.');
  }
  if (JSON.stringify(binding.coordinateMapping) !== JSON.stringify(navigationAuthority.coordinateMapping)) {
    throw new RangeError('Side assault coordinate mapping must match its navigation authority.');
  }

  const navigation: GroundNavigationMap = {
    bounds: { ...navigationAuthority.groundNavigation.bounds },
    playableArea: navigationAuthority.groundNavigation.playableArea.map(clonePoint),
    gridSize: navigationAuthority.groundNavigation.gridSize,
    obstacles: [
      ...(binding.navigationSource.obstaclePolicy === 'INHERIT_NAVIGATION_PLUS_ADDITIONS'
        ? navigationAuthority.groundNavigation.obstacles.map((obstacle) => ({
          id: obstacle.id,
          points: obstacle.points.map(clonePoint),
        }))
        : []),
      ...binding.additionalNavigationObstacles.map((obstacle) => ({
        id: obstacle.id,
        points: obstacle.points.map(clonePoint),
      })),
    ],
  };
  const obstacleIds = new Set<string>();
  for (const obstacle of navigation.obstacles) {
    requireText(obstacle.id, 'navigation obstacle id');
    if (obstacleIds.has(obstacle.id)) throw new RangeError(`Duplicate side assault obstacle id: ${obstacle.id}.`);
    obstacleIds.add(obstacle.id);
    requirePolygon(obstacle.points, `obstacle ${obstacle.id}`);
  }
  for (const id of binding.lineOfSightBlockerIds) {
    if (!obstacleIds.has(id)) throw new RangeError(`Unknown side assault line-of-sight blocker id: ${id}.`);
  }

  const campIds = new Set<string>();
  for (const routeId of ROUTE_IDS) {
    const camp = binding.sortieCamps[routeId];
    if (!camp || camp.routeId !== routeId) throw new RangeError(`Missing sortie camp for ${routeId}.`);
    requireText(camp.id, `sortieCamps.${routeId}.id`);
    requireText(camp.label, `sortieCamps.${routeId}.label`);
    requireText(camp.sceneObjectPath, `sortieCamps.${routeId}.sceneObjectPath`);
    if (campIds.has(camp.id)) throw new RangeError(`Duplicate sortie camp id: ${camp.id}.`);
    campIds.add(camp.id);
    requireWalkable(navigation, camp.center, MAX_SQUAD_CLEARANCE, `sortieCamps.${routeId}.center`);
    if (camp.sortieSlots.length < 6) throw new RangeError(`${routeId} requires six sortie slots.`);
    camp.sortieSlots.forEach((slot, index) =>
      requireWalkable(navigation, slot, MAX_SQUAD_CLEARANCE, `sortieCamps.${routeId}.sortieSlots[${index}]`));

    const route = binding.routes[routeId];
    validateRoute(route, routeId, camp.id, navigation);
  }

  const crossIds = new Set<string>();
  for (const connector of binding.crossConnectors) {
    requireText(connector.id, 'crossConnectors[].id');
    if (crossIds.has(connector.id)) throw new RangeError(`Duplicate cross connector id: ${connector.id}.`);
    crossIds.add(connector.id);
    if (connector.fromRouteId === connector.toRouteId) {
      throw new RangeError(`${connector.id} must connect distinct routes.`);
    }
    const fromRoute = binding.routes[connector.fromRouteId];
    const toRoute = binding.routes[connector.toRouteId];
    const fromStage = fromRoute.stages.find((stage) => stage.id === connector.fromStageId);
    const toStage = toRoute.stages.find((stage) => stage.id === connector.toStageId);
    if (!fromStage || !toStage) throw new RangeError(`${connector.id} references an unknown route stage.`);
    validateTravelChain(
      navigation,
      [fromStage.anchor, ...connector.waypoints, toStage.anchor],
      `${connector.id}.travelChain`,
    );
  }
  for (const fromRouteId of ROUTE_IDS) {
    for (const toRouteId of ROUTE_IDS) {
      if (fromRouteId === toRouteId) continue;
      if (!binding.crossConnectors.some((entry) =>
        entry.fromRouteId === fromRouteId && entry.toRouteId === toRouteId)) {
        throw new RangeError(`Missing cross connector ${fromRouteId} -> ${toRouteId}.`);
      }
    }
  }

  for (const id of STRUCTURE_IDS) {
    const structure = binding.structures[id];
    if (!structure || structure.id !== id) throw new RangeError(`Missing side assault structure ${id}.`);
    requireText(structure.label, `structures.${id}.label`);
    requireText(structure.sceneObjectPath, `structures.${id}.sceneObjectPath`);
    requirePolygon(structure.footprint, `structures.${id}.footprint`);
    if (structure.attackStations.length === 0) throw new RangeError(`${id} requires attack stations.`);
    structure.attackStations.forEach((station, index) =>
      requireWalkable(navigation, station, MAX_SQUAD_CLEARANCE, `${id}.attackStations[${index}]`));
  }
  for (const id of ANCHOR_IDS) {
    requireWalkable(navigation, binding.defenderAnchors[id], MAX_SQUAD_CLEARANCE, `defenderAnchors.${id}`);
  }

  return deepFreeze({ binding, navigation });
}

export const NO328_SIDE_ASSAULT_MAP = validateSideAssaultMapBinding(
  sideAssaultBindingJson as unknown as Readonly<SideAssaultMapBindingDefinition>,
);

function validateRoute(
  route: Readonly<SideAssaultRouteDefinition>,
  routeId: SideAssaultRouteId,
  campId: string,
  navigation: Readonly<GroundNavigationMap>,
): void {
  if (!route || route.id !== routeId) throw new RangeError(`Missing side assault route ${routeId}.`);
  if (route.campId !== campId) throw new RangeError(`${routeId} camp binding mismatch.`);
  requireText(route.label, `routes.${routeId}.label`);
  if (route.stages.length < 3) throw new RangeError(`${routeId} requires at least three route stages.`);
  if (route.stages[0].kind !== 'CAMP') throw new RangeError(`${routeId} must begin at a CAMP stage.`);
  if (!route.stages.some((stage) => stage.kind === 'TOWER')
    || !route.stages.some((stage) => stage.kind === 'CORE')) {
    throw new RangeError(`${routeId} must expose TOWER and CORE stages.`);
  }
  const stageIds = new Set<string>();
  for (const [index, stage] of route.stages.entries()) {
    requireText(stage.id, `routes.${routeId}.stages[${index}].id`);
    requireText(stage.label, `routes.${routeId}.stages[${index}].label`);
    requireText(stage.sceneObjectPath, `routes.${routeId}.stages[${index}].sceneObjectPath`);
    if (stageIds.has(stage.id)) throw new RangeError(`Duplicate ${routeId} stage id: ${stage.id}.`);
    stageIds.add(stage.id);
    requireWalkable(navigation, stage.anchor, MAX_SQUAD_CLEARANCE, `${stage.id}.anchor`);
  }
  if (route.connectors.length !== route.stages.length - 1) {
    throw new RangeError(`${routeId} requires one connector between every adjacent stage.`);
  }
  route.connectors.forEach((connector, index) => {
    requireText(connector.id, `routes.${routeId}.connectors[${index}].id`);
    const from = route.stages[index];
    const to = route.stages[index + 1];
    if (connector.fromStageId !== from.id || connector.toStageId !== to.id) {
      throw new RangeError(`${connector.id} must connect adjacent ${routeId} stages in order.`);
    }
    validateTravelChain(navigation, [from.anchor, ...connector.waypoints, to.anchor], connector.id);
  });
}

function validateTravelChain(
  navigation: Readonly<GroundNavigationMap>,
  points: readonly Readonly<Point>[],
  path: string,
): void {
  points.forEach((point, index) => requireWalkable(navigation, point, 0, `${path}[${index}]`));
  for (let index = 0; index < points.length - 1; index += 1) {
    if (findGroundPath(navigation, points[index], points[index + 1], MAX_SQUAD_CLEARANCE).length === 0) {
      throw new RangeError(`${path}[${index}] cannot reach its next route point.`);
    }
  }
}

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

function clonePoint(point: Readonly<Point>): Point {
  return { x: point.x, y: point.y };
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
