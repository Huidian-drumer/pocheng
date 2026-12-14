import type { MapDefinition, PhaseScenario, RouteHint } from './mapTypes';
import type { Faction, Point, UnitLayer } from './types';

const GRID_SIZE = 20;
const DIRECTIONS = [
  { x: 1, y: 0, cost: 1 }, { x: -1, y: 0, cost: 1 }, { x: 0, y: 1, cost: 1 }, { x: 0, y: -1, cost: 1 },
  { x: 1, y: 1, cost: Math.SQRT2 }, { x: 1, y: -1, cost: Math.SQRT2 },
  { x: -1, y: 1, cost: Math.SQRT2 }, { x: -1, y: -1, cost: Math.SQRT2 },
];
interface GridNode { x: number; y: number }
export interface NavigationObstacle { position: Point; radius: number }
export interface NavigationTopology {
  gatePassable: boolean;
  breachedSegmentIds: string[];
}

export function pointInPolygon(point: Point, polygon: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]; const b = polygon[j];
    const crosses = a.y > point.y !== b.y > point.y;
    const intersectX = ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y || Number.EPSILON) + a.x;
    if (crosses && point.x < intersectX) inside = !inside;
  }
  return inside;
}

export function isPointInDeploymentZone(scenario: PhaseScenario, faction: Faction, point: Point): boolean {
  return scenario.deploymentZones[faction].some((zone) => pointInPolygon(point, zone.points));
}

export function isPointOnWall(map: MapDefinition, point: Point): boolean {
  return pointInPolygon(point, map.wallWalkArea.points);
}

export function isPointWalkable(
  map: MapDefinition,
  point: Point,
  clearance = 0,
  dynamicObstacles: NavigationObstacle[] = [],
  topology: NavigationTopology = { gatePassable: true, breachedSegmentIds: map.wallSegments.filter((segment) => segment.breachable).map((segment) => segment.id) },
  layer: UnitLayer = 'ground',
): boolean {
  if (layer === 'wall') return pointInPolygon(point, map.wallWalkArea.points);
  if (!pointInPolygon(point, map.playableArea.points)) return false;
  if (distanceToPolygonEdges(point, map.playableArea.points) < clearance) return false;
  if (map.obstacles.some((obstacle) => pointInPolygon(point, obstacle.points) || distanceToPolygonEdges(point, obstacle.points) < clearance)) return false;
  if (dynamicObstacles.some((obstacle) => pointDistance(point, obstacle.position) < obstacle.radius + clearance)) return false;

  for (const segment of map.wallSegments) {
    if (topology.breachedSegmentIds.includes(segment.id)) continue;
    if (distanceToSegment(point, segment.from, segment.to) <= segment.thickness / 2 + clearance) return false;
  }
  if (!topology.gatePassable) {
    const gate = map.gate;
    if (Math.abs(point.x - gate.position.x) <= gate.width / 2 + clearance && Math.abs(point.y - gate.position.y) <= gate.depth / 2 + clearance) return false;
  }
  return true;
}

export function hasLineOfSight(
  map: MapDefinition,
  from: Point,
  to: Point,
  clearance = 2,
  dynamicObstacles: NavigationObstacle[] = [],
  topology?: NavigationTopology,
  layer: UnitLayer = 'ground',
): boolean {
  const distance = pointDistance(from, to);
  const samples = Math.max(2, Math.ceil(distance / 10));
  for (let index = 1; index < samples; index += 1) {
    const ratio = index / samples;
    const point = { x: from.x + (to.x - from.x) * ratio, y: from.y + (to.y - from.y) * ratio };
    if (!isPointWalkable(map, point, clearance, dynamicObstacles, topology, layer)) return false;
  }
  return true;
}

export function findPath(
  map: MapDefinition,
  start: Point,
  goal: Point,
  clearance = 10,
  dynamicObstacles: NavigationObstacle[] = [],
  topology?: NavigationTopology,
  layer: UnitLayer = 'ground',
): Point[] {
  if (!isPointWalkable(map, start, Math.min(clearance, 4), dynamicObstacles, topology, layer)
    || !isPointWalkable(map, goal, clearance, dynamicObstacles, topology, layer)) return [];
  if (hasLineOfSight(map, start, goal, clearance, dynamicObstacles, topology, layer)) return [{ ...goal }];

  const columns = Math.ceil(map.bounds.width / GRID_SIZE); const rows = Math.ceil(map.bounds.height / GRID_SIZE);
  const startNode = nearestWalkableNode(map, worldToGrid(start), columns, rows, clearance, dynamicObstacles, topology, layer);
  const goalNode = nearestWalkableNode(map, worldToGrid(goal), columns, rows, clearance, dynamicObstacles, topology, layer);
  if (!startNode || !goalNode) return [];
  const key = (node: GridNode): string => `${node.x},${node.y}`;
  const open: GridNode[] = [startNode]; const openKeys = new Set([key(startNode)]);
  const cameFrom = new Map<string, GridNode>(); const gScore = new Map<string, number>([[key(startNode), 0]]);
  const fScore = new Map<string, number>([[key(startNode), gridDistance(startNode, goalNode)]]);

  while (open.length > 0) {
    open.sort((a, b) => (fScore.get(key(a)) ?? Infinity) - (fScore.get(key(b)) ?? Infinity));
    const current = open.shift(); if (!current) break; openKeys.delete(key(current));
    if (current.x === goalNode.x && current.y === goalNode.y) {
      const worldPath = reconstructPath(cameFrom, current).slice(1).map(gridToWorld); worldPath.push({ ...goal });
      return smoothPath(map, start, worldPath, clearance, dynamicObstacles, topology, layer);
    }
    for (const direction of DIRECTIONS) {
      const neighbor = { x: current.x + direction.x, y: current.y + direction.y };
      if (neighbor.x < 0 || neighbor.y < 0 || neighbor.x >= columns || neighbor.y >= rows) continue;
      const point = gridToWorld(neighbor);
      if (!isPointWalkable(map, point, clearance, dynamicObstacles, topology, layer)) continue;
      if (direction.x !== 0 && direction.y !== 0) {
        if (!isPointWalkable(map, gridToWorld({ x: current.x + direction.x, y: current.y }), clearance, dynamicObstacles, topology, layer)
          || !isPointWalkable(map, gridToWorld({ x: current.x, y: current.y + direction.y }), clearance, dynamicObstacles, topology, layer)) continue;
      }
      const tentative = (gScore.get(key(current)) ?? Infinity) + direction.cost * movementWeight(map, point, layer);
      const neighborKey = key(neighbor); if (tentative >= (gScore.get(neighborKey) ?? Infinity)) continue;
      cameFrom.set(neighborKey, current); gScore.set(neighborKey, tentative);
      fScore.set(neighborKey, tentative + gridDistance(neighbor, goalNode));
      if (!openKeys.has(neighborKey)) { open.push(neighbor); openKeys.add(neighborKey); }
    }
  }
  return [];
}

export function pathLength(start: Point, path: Point[]): number { let length = 0; let previous = start; for (const point of path) { length += pointDistance(previous, point); previous = point; } return length; }
export function routeHintLength(route: RouteHint): number { return pathLength(route.points[0], route.points.slice(1)); }

function movementWeight(map: MapDefinition, point: Point, layer: UnitLayer): number {
  if (layer === 'wall') return 0.88;
  const onRoad = map.routeHints.some((route) => route.kind !== 'inner' && distanceToPolyline(point, route.points) <= route.width * 0.42);
  if (onRoad) return 0.76;
  return map.terrainZones.some((zone) => zone.kind === 'forest' && pointInPolygon(point, zone.points)) ? 1.14 : 1;
}
function nearestWalkableNode(map: MapDefinition, origin: GridNode, columns: number, rows: number, clearance: number, dynamic: NavigationObstacle[], topology: NavigationTopology | undefined, layer: UnitLayer): GridNode | null {
  for (let radius = 0; radius <= 5; radius += 1) for (let y = origin.y - radius; y <= origin.y + radius; y += 1) for (let x = origin.x - radius; x <= origin.x + radius; x += 1) {
    if (x < 0 || y < 0 || x >= columns || y >= rows) continue; const node = { x, y };
    if (isPointWalkable(map, gridToWorld(node), clearance, dynamic, topology, layer)) return node;
  }
  return null;
}
function reconstructPath(cameFrom: Map<string, GridNode>, current: GridNode): GridNode[] { const path = [current]; let cursor = current; while (cameFrom.has(`${cursor.x},${cursor.y}`)) { cursor = cameFrom.get(`${cursor.x},${cursor.y}`)!; path.unshift(cursor); } return path; }
function smoothPath(map: MapDefinition, start: Point, path: Point[], clearance: number, dynamic: NavigationObstacle[], topology: NavigationTopology | undefined, layer: UnitLayer): Point[] {
  const smoothed: Point[] = []; let anchor = start; let index = 0;
  while (index < path.length) { let furthest = index; for (let candidate = index; candidate < path.length; candidate += 1) { if (!hasLineOfSight(map, anchor, path[candidate], clearance, dynamic, topology, layer)) break; furthest = candidate; } smoothed.push(path[furthest]); anchor = path[furthest]; index = furthest + 1; }
  return smoothed;
}
function worldToGrid(point: Point): GridNode { return { x: Math.floor(point.x / GRID_SIZE), y: Math.floor(point.y / GRID_SIZE) }; }
function gridToWorld(node: GridNode): Point { return { x: node.x * GRID_SIZE + GRID_SIZE / 2, y: node.y * GRID_SIZE + GRID_SIZE / 2 }; }
function gridDistance(a: GridNode, b: GridNode): number { return Math.hypot(a.x - b.x, a.y - b.y); }
function pointDistance(a: Point, b: Point): number { return Math.hypot(a.x - b.x, a.y - b.y); }
function distanceToPolygonEdges(point: Point, polygon: Point[]): number { let minimum = Infinity; for (let index = 0; index < polygon.length; index += 1) minimum = Math.min(minimum, distanceToSegment(point, polygon[index], polygon[(index + 1) % polygon.length])); return minimum; }
function distanceToPolyline(point: Point, line: Point[]): number { let minimum = Infinity; for (let index = 0; index < line.length - 1; index += 1) minimum = Math.min(minimum, distanceToSegment(point, line[index], line[index + 1])); return minimum; }
function distanceToSegment(point: Point, start: Point, end: Point): number { const dx = end.x - start.x; const dy = end.y - start.y; if (dx === 0 && dy === 0) return pointDistance(point, start); const ratio = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy))); return pointDistance(point, { x: start.x + ratio * dx, y: start.y + ratio * dy }); }
