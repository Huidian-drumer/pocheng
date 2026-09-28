import type { Point } from './types';

export interface GroundObstacle {
  id: string;
  points: Point[];
}

export interface GroundNavigationMap {
  bounds: { width: number; height: number };
  playableArea: Point[];
  obstacles: GroundObstacle[];
  gridSize: number;
}

interface GridNode {
  x: number;
  y: number;
}

const DIRECTIONS = [
  { x: 1, y: 0, cost: 1 },
  { x: -1, y: 0, cost: 1 },
  { x: 0, y: 1, cost: 1 },
  { x: 0, y: -1, cost: 1 },
  { x: 1, y: 1, cost: Math.SQRT2 },
  { x: 1, y: -1, cost: Math.SQRT2 },
  { x: -1, y: 1, cost: Math.SQRT2 },
  { x: -1, y: -1, cost: Math.SQRT2 },
] as const;

export function pointInPolygon(point: Point, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let index = 0, previousIndex = polygon.length - 1; index < polygon.length; previousIndex = index, index += 1) {
    const current = polygon[index];
    const previous = polygon[previousIndex];
    const crosses = current.y > point.y !== previous.y > point.y;
    const intersectionX = ((previous.x - current.x) * (point.y - current.y))
      / (previous.y - current.y || Number.EPSILON) + current.x;
    if (crosses && point.x < intersectionX) inside = !inside;
  }
  return inside;
}

export function isGroundPointWalkable(map: GroundNavigationMap, point: Point, clearance = 0): boolean {
  if (!pointInPolygon(point, map.playableArea)) return false;
  if (distanceToPolygonEdges(point, map.playableArea) < clearance) return false;
  return !map.obstacles.some((obstacle) => pointInPolygon(point, obstacle.points)
    || distanceToPolygonEdges(point, obstacle.points) < clearance);
}

export function hasGroundLineOfSight(
  map: GroundNavigationMap,
  from: Point,
  to: Point,
  clearance = 0,
): boolean {
  const distance = pointDistance(from, to);
  const sampleSpacing = Math.max(4, map.gridSize / 2);
  const samples = Math.max(2, Math.ceil(distance / sampleSpacing));
  for (let index = 1; index < samples; index += 1) {
    const ratio = index / samples;
    const point = {
      x: from.x + (to.x - from.x) * ratio,
      y: from.y + (to.y - from.y) * ratio,
    };
    if (!isGroundPointWalkable(map, point, clearance)) return false;
  }
  return true;
}

export function findGroundPath(
  map: GroundNavigationMap,
  start: Point,
  goal: Point,
  clearance = 0,
): Point[] {
  if (!isGroundPointWalkable(map, start, Math.min(clearance, 4))
    || !isGroundPointWalkable(map, goal, clearance)) return [];
  if (hasGroundLineOfSight(map, start, goal, clearance)) return [{ ...goal }];

  const columns = Math.ceil(map.bounds.width / map.gridSize);
  const rows = Math.ceil(map.bounds.height / map.gridSize);
  const startNode = nearestWalkableNode(map, worldToGrid(map, start), columns, rows, clearance);
  const goalNode = nearestWalkableNode(map, worldToGrid(map, goal), columns, rows, clearance);
  if (!startNode || !goalNode) return [];

  const key = (node: GridNode): string => `${node.x},${node.y}`;
  const open: GridNode[] = [startNode];
  const openKeys = new Set([key(startNode)]);
  const cameFrom = new Map<string, GridNode>();
  const gScore = new Map<string, number>([[key(startNode), 0]]);
  const fScore = new Map<string, number>([[key(startNode), gridDistance(startNode, goalNode)]]);

  while (open.length > 0) {
    open.sort((left, right) => (fScore.get(key(left)) ?? Infinity) - (fScore.get(key(right)) ?? Infinity));
    const current = open.shift();
    if (!current) break;
    openKeys.delete(key(current));

    if (current.x === goalNode.x && current.y === goalNode.y) {
      const worldPath = reconstructPath(cameFrom, current).slice(1).map((node) => gridToWorld(map, node));
      worldPath.push({ ...goal });
      return smoothPath(map, start, worldPath, clearance);
    }

    for (const direction of DIRECTIONS) {
      const neighbor = { x: current.x + direction.x, y: current.y + direction.y };
      if (neighbor.x < 0 || neighbor.y < 0 || neighbor.x >= columns || neighbor.y >= rows) continue;
      if (!isGroundPointWalkable(map, gridToWorld(map, neighbor), clearance)) continue;
      if (direction.x !== 0 && direction.y !== 0) {
        const horizontal = gridToWorld(map, { x: current.x + direction.x, y: current.y });
        const vertical = gridToWorld(map, { x: current.x, y: current.y + direction.y });
        if (!isGroundPointWalkable(map, horizontal, clearance)
          || !isGroundPointWalkable(map, vertical, clearance)) continue;
      }

      const currentKey = key(current);
      const neighborKey = key(neighbor);
      const tentativeScore = (gScore.get(currentKey) ?? Infinity) + direction.cost;
      if (tentativeScore >= (gScore.get(neighborKey) ?? Infinity)) continue;
      cameFrom.set(neighborKey, current);
      gScore.set(neighborKey, tentativeScore);
      fScore.set(neighborKey, tentativeScore + gridDistance(neighbor, goalNode));
      if (!openKeys.has(neighborKey)) {
        open.push(neighbor);
        openKeys.add(neighborKey);
      }
    }
  }
  return [];
}

function nearestWalkableNode(
  map: GroundNavigationMap,
  origin: GridNode,
  columns: number,
  rows: number,
  clearance: number,
): GridNode | null {
  for (let radius = 0; radius <= 5; radius += 1) {
    for (let y = origin.y - radius; y <= origin.y + radius; y += 1) {
      for (let x = origin.x - radius; x <= origin.x + radius; x += 1) {
        if (x < 0 || y < 0 || x >= columns || y >= rows) continue;
        const node = { x, y };
        if (isGroundPointWalkable(map, gridToWorld(map, node), clearance)) return node;
      }
    }
  }
  return null;
}

function reconstructPath(cameFrom: Map<string, GridNode>, current: GridNode): GridNode[] {
  const path = [current];
  let cursor = current;
  while (cameFrom.has(`${cursor.x},${cursor.y}`)) {
    cursor = cameFrom.get(`${cursor.x},${cursor.y}`)!;
    path.unshift(cursor);
  }
  return path;
}

function smoothPath(map: GroundNavigationMap, start: Point, path: Point[], clearance: number): Point[] {
  const smoothed: Point[] = [];
  let anchor = start;
  let index = 0;
  while (index < path.length) {
    let furthest = index;
    for (let candidate = index; candidate < path.length; candidate += 1) {
      if (!hasGroundLineOfSight(map, anchor, path[candidate], clearance)) break;
      furthest = candidate;
    }
    smoothed.push(path[furthest]);
    anchor = path[furthest];
    index = furthest + 1;
  }
  return smoothed;
}

function worldToGrid(map: GroundNavigationMap, point: Point): GridNode {
  return { x: Math.floor(point.x / map.gridSize), y: Math.floor(point.y / map.gridSize) };
}

function gridToWorld(map: GroundNavigationMap, node: GridNode): Point {
  return {
    x: node.x * map.gridSize + map.gridSize / 2,
    y: node.y * map.gridSize + map.gridSize / 2,
  };
}

function gridDistance(left: GridNode, right: GridNode): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function pointDistance(left: Point, right: Point): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function distanceToPolygonEdges(point: Point, polygon: readonly Point[]): number {
  let minimum = Infinity;
  for (let index = 0; index < polygon.length; index += 1) {
    minimum = Math.min(minimum, distanceToSegment(point, polygon[index], polygon[(index + 1) % polygon.length]));
  }
  return minimum;
}

function distanceToSegment(point: Point, start: Point, end: Point): number {
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  if (deltaX === 0 && deltaY === 0) return pointDistance(point, start);
  const ratio = Math.max(0, Math.min(1,
    ((point.x - start.x) * deltaX + (point.y - start.y) * deltaY)
      / (deltaX * deltaX + deltaY * deltaY)));
  return pointDistance(point, { x: start.x + ratio * deltaX, y: start.y + ratio * deltaY });
}
