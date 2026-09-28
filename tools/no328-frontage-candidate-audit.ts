import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  findGroundPath,
  hasGroundLineOfSight,
  isGroundPointWalkable,
  type GroundNavigationMap,
} from '../src/game/g1/groundNavigation';
import { G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import type { GameplayRole, Point } from '../src/game/g1/types';
import { NO328_BREAKTHROUGH_MAP } from '../src/game/breakthrough/BreakthroughMap';
import { BreakthroughRuntime } from '../src/game/breakthrough/BreakthroughRuntime';
import type { BreakthroughStructureId } from '../src/game/breakthrough/types';

const output = resolve(process.argv[2] ?? '_tmp/NO328_FRONTAGE_CANDIDATE_AUDIT.json');
const roles: readonly GameplayRole[] = ['infantry', 'spearman', 'archer', 'shield'];
const sources: readonly Point[] = [
  { x: 660, y: 386 },
  { x: 719.128, y: 474.492 },
  { x: 500.8, y: 198.2 },
  { x: 189.1, y: 611.9 },
];

const losMap: GroundNavigationMap = {
  ...NO328_BREAKTHROUGH_MAP.navigation,
  obstacles: NO328_BREAKTHROUGH_MAP.navigation.obstacles
    .filter((obstacle) => obstacle.id !== 'tower-cannon-l3-center-north'),
};

const audit = {
  task: 'V1_NO328_COMBAT_FRONTAGE_AND_READABILITY_REPAIR',
  generatedAtUtc: new Date().toISOString(),
  mapLayoutVersion: NO328_BREAKTHROUGH_MAP.binding.mapLayoutVersion,
  mapHash: NO328_BREAKTHROUGH_MAP.binding.contentHash,
  method: 'RUNTIME_GENERATED_CANDIDATES_WITH_WALKABLE_RANGE_LOS_AND_PATH_RECHECK',
  structures: Object.fromEntries((['TOWER_01', 'CORE_01'] as const).map((structureId) => [
    structureId,
    Object.fromEntries(roles.map((role) => [role, candidates(structureId, role)])),
  ])),
};

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(audit, null, 2)}\n`, 'utf8');
process.stdout.write(`${output}\n`);

function candidates(structureId: BreakthroughStructureId, role: GameplayRole) {
  const definition = G1_ROLE_DEFINITIONS[role];
  const structure = NO328_BREAKTHROUGH_MAP.binding.structures[structureId];
  const runtime = new BreakthroughRuntime({ map: NO328_BREAKTHROUGH_MAP });
  const generated = (runtime as unknown as {
    stationGeometry(roleId: GameplayRole, targetId: BreakthroughStructureId): readonly {
      candidateId: string;
      position: Point;
      band: 'MELEE' | 'RANGED';
      formationLayer: 'MELEE_FRONT' | 'RANGED_REAR' | 'RANGED_FRONT_FALLBACK';
      preference: number;
    }[];
  }).stationGeometry(role, structureId);
  const result: Array<{
    candidateId: string;
    point: Point;
    band: 'MELEE' | 'RANGED';
    formationLayer: 'MELEE_FRONT' | 'RANGED_REAR' | 'RANGED_FRONT_FALLBACK';
    preference: number;
    boundaryDistance: number;
    reachableFrom: number;
    shortestPathDistance: number;
  }> = [];
  for (const generatedCandidate of generated) {
      const point = generatedCandidate.position;
      if (!isGroundPointWalkable(NO328_BREAKTHROUGH_MAP.navigation, point, definition.radius)) continue;
      const boundary = closestBoundaryPoint(structure.footprint, point);
      const boundaryDistance = distance(point, boundary);
      if (boundaryDistance > definition.attackRange + 1e-6) continue;
      const rayTarget = moveToward(boundary, point, 0.5);
      if (!hasGroundLineOfSight(losMap, point, rayTarget, 0)) continue;
      const paths = sources
        .map((source) => findGroundPath(NO328_BREAKTHROUGH_MAP.navigation, source, point, definition.radius))
        .filter((path) => path.length > 0)
        .map((path) => pathDistance(path));
      if (paths.length === 0) continue;
      result.push({
        candidateId: generatedCandidate.candidateId,
        point,
        band: generatedCandidate.band,
        formationLayer: generatedCandidate.formationLayer,
        preference: generatedCandidate.preference,
        boundaryDistance: round(boundaryDistance),
        reachableFrom: paths.length,
        shortestPathDistance: round(Math.min(...paths)),
      });
  }
  return result.sort((left, right) => left.preference - right.preference
    || left.boundaryDistance - right.boundaryDistance
    || left.shortestPathDistance - right.shortestPathDistance
    || left.point.x - right.point.x || left.point.y - right.point.y);
}

function closestBoundaryPoint(footprint: readonly Readonly<Point>[], point: Readonly<Point>): Point {
  let best = { ...footprint[0] };
  let bestDistance = Infinity;
  for (let index = 0; index < footprint.length; index += 1) {
    const candidate = closestPointOnSegment(point, footprint[index], footprint[(index + 1) % footprint.length]);
    const candidateDistance = distance(point, candidate);
    if (candidateDistance < bestDistance) {
      best = candidate;
      bestDistance = candidateDistance;
    }
  }
  return best;
}

function closestPointOnSegment(point: Readonly<Point>, start: Readonly<Point>, end: Readonly<Point>): Point {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= Number.EPSILON) return { ...start };
  const scalar = Math.max(0, Math.min(1,
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  return { x: start.x + dx * scalar, y: start.y + dy * scalar };
}

function moveToward(start: Readonly<Point>, target: Readonly<Point>, amount: number): Point {
  const dx = target.x - start.x;
  const dy = target.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length <= Number.EPSILON) return { ...start };
  return { x: start.x + dx / length * amount, y: start.y + dy / length * amount };
}

function pathDistance(path: readonly Readonly<Point>[]): number {
  let total = 0;
  for (let index = 1; index < path.length; index += 1) total += distance(path[index - 1], path[index]);
  return total;
}

function distance(left: Readonly<Point>, right: Readonly<Point>): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}
