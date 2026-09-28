import { findGroundPath } from '../g1/groundNavigation';
import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import type { Point } from '../g1/types';
import { NO328_BREAKTHROUGH_MAP } from './BreakthroughMap';
import { BREAKTHROUGH_MODE_ID, type BreakthroughRuntimeMap } from './types';

export interface BreakthroughMeasuredPath {
  readonly from: Readonly<Point>;
  readonly to: Readonly<Point>;
  readonly waypoints: readonly Readonly<Point>[];
  readonly distance: number;
}

export interface BreakthroughPathEvidence {
  readonly schemaVersion: 1;
  readonly modeId: typeof BREAKTHROUGH_MODE_ID;
  readonly mapLayoutVersion: string;
  readonly contentHash: string;
  readonly navigationAlgorithm: 'findGroundPath';
  readonly clearanceRole: 'shield';
  readonly clearance: number;
  readonly routes: Readonly<{
    mainDeploymentToTowerNorthStation: Readonly<BreakthroughMeasuredPath>;
    flankDeploymentToTowerNorthStation: Readonly<BreakthroughMeasuredPath>;
    towerNorthStationToCoreWestStation: Readonly<BreakthroughMeasuredPath>;
  }>;
  readonly routeRelationship: Readonly<{
    flankLongerThanMainBy: number;
    firstSharedWaypoint: Readonly<Point> | null;
    flankIndependentPrefixWaypointCount: number;
    flankDoesNotImmediatelyMerge: boolean;
  }>;
}

export function buildBreakthroughPathEvidence(
  map: Readonly<BreakthroughRuntimeMap> = NO328_BREAKTHROUGH_MAP,
): Readonly<BreakthroughPathEvidence> {
  const clearance = G1_ROLE_DEFINITIONS.shield.radius;
  const towerStation = map.binding.structures.TOWER_01.attackStations[0];
  const main = measuredPath(
    map,
    map.binding.deploymentZones.DEPLOY_MAIN.center,
    towerStation,
    clearance,
  );
  const flank = measuredPath(
    map,
    map.binding.deploymentZones.DEPLOY_FLANK.center,
    towerStation,
    clearance,
  );
  const coreCandidates = map.binding.structures.CORE_01.attackStations
    .map((station) => measuredPath(map, towerStation, station, clearance))
    .filter((candidate) => candidate.waypoints.length > 0)
    .sort((left, right) => left.distance - right.distance
      || left.to.x - right.to.x || left.to.y - right.to.y);
  const towerToCore = coreCandidates[0];
  if (main.waypoints.length === 0 || flank.waypoints.length === 0 || !towerToCore) {
    throw new Error('NO328 Breakthrough path evidence requires all three routes to be reachable.');
  }
  const firstShared = firstSharedWaypoint(flank.waypoints, main.waypoints);
  const independentCount = firstShared
    ? flank.waypoints.findIndex((point) => pointsEqual(point, firstShared))
    : flank.waypoints.length;
  return deepFreeze({
    schemaVersion: 1 as const,
    modeId: BREAKTHROUGH_MODE_ID,
    mapLayoutVersion: map.binding.mapLayoutVersion,
    contentHash: map.binding.contentHash,
    navigationAlgorithm: 'findGroundPath' as const,
    clearanceRole: 'shield' as const,
    clearance,
    routes: {
      mainDeploymentToTowerNorthStation: main,
      flankDeploymentToTowerNorthStation: flank,
      towerNorthStationToCoreWestStation: towerToCore,
    },
    routeRelationship: {
      flankLongerThanMainBy: rounded(flank.distance - main.distance),
      firstSharedWaypoint: firstShared ? clonePoint(firstShared) : null,
      flankIndependentPrefixWaypointCount: independentCount,
      flankDoesNotImmediatelyMerge: independentCount >= 2
        && flank.distance > main.distance + 100,
    },
  });
}

function measuredPath(
  map: Readonly<BreakthroughRuntimeMap>,
  from: Readonly<Point>,
  to: Readonly<Point>,
  clearance: number,
): BreakthroughMeasuredPath {
  const waypoints = findGroundPath(map.navigation, from, to, clearance);
  return {
    from: clonePoint(from),
    to: clonePoint(to),
    waypoints: waypoints.map(clonePoint),
    distance: rounded(pathDistance(from, waypoints)),
  };
}

function firstSharedWaypoint(
  primary: readonly Readonly<Point>[],
  other: readonly Readonly<Point>[],
): Readonly<Point> | null {
  return primary.find((point) => other.some((candidate) => pointsEqual(point, candidate))) ?? null;
}

function pathDistance(start: Readonly<Point>, path: readonly Readonly<Point>[]): number {
  let distance = 0;
  let cursor = start;
  for (const point of path) {
    distance += Math.hypot(point.x - cursor.x, point.y - cursor.y);
    cursor = point;
  }
  return distance;
}

function rounded(value: number): number {
  return Number(value.toFixed(3));
}

function pointsEqual(left: Readonly<Point>, right: Readonly<Point>): boolean {
  return Math.abs(left.x - right.x) < 1e-6 && Math.abs(left.y - right.y) < 1e-6;
}

function clonePoint(point: Readonly<Point>): Point {
  return { x: point.x, y: point.y };
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
