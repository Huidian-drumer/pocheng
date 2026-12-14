import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { GameplayRole } from '../src/game/g1/types';
import { NO328OriginalRoadLiveMarchRuntime } from '../src/game/no328-road-live-march/NO328OriginalRoadLiveMarchRuntime';
import type { RoadLiveMarchUiRouteId } from '../src/game/no328-road-live-march/types';

const OUTPUT = resolve('docs/reports/evidence/no328-original-road-current-play');
const ROLES: readonly GameplayRole[] = ['shield', 'infantry', 'archer', 'spearman', 'infantry', 'archer'];

const scenarios = [
  runScenario('MAIN_CONCENTRATED', ['MAIN', 'MAIN', 'MAIN', 'MAIN', 'MAIN', 'MAIN'], false),
  runScenario('MAIN_FLANK_SPLIT', ['MAIN', 'FLANK', 'MAIN', 'FLANK', 'MAIN', 'FLANK'], false),
  runScenario('SPLIT_WITH_ONE_RALLY', ['MAIN', 'FLANK', 'MAIN', 'FLANK', 'MAIN', 'FLANK'], true),
];

mkdirSync(OUTPUT, { recursive: true });
writeFileSync(resolve(OUTPUT, 'NO328_ORIGINAL_ROAD_CURRENT_PLAY_DIAGNOSTIC.json'), `${JSON.stringify({
  schemaVersion: 1,
  evidenceClass: 'OFFLINE_SIMULATION_DIAGNOSTIC_NOT_WINDOWS_POINTER',
  generatedAtUtc: new Date().toISOString(),
  fixedStepMs: 50,
  frozenRoadContract: 'NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1@1.1.0',
  note: 'Uses the same TypeScript Runtime and ControlSimulation as the packaged sidecar. It does not prove Tuanjie rendering or pointer input.',
  scenarios,
}, null, 2)}\n`, 'utf8');

function runScenario(
  scenarioId: string,
  routes: readonly RoadLiveMarchUiRouteId[],
  useRally: boolean,
) {
  const runtime = new NO328OriginalRoadLiveMarchRuntime();
  let steps = 0;
  const sortieTicks: number[] = [];
  for (let index = 0; index < ROLES.length; index += 1) {
    const role = ROLES[index];
    const route = routes[index];
    runtime.selectRole(role);
    if (runtime.getPresentationSnapshot().selectedRoute !== route) runtime.selectRoute(route);
    for (;;) {
      const result = runtime.sortie();
      if (result.accepted) {
        sortieTicks.push(runtime.getPresentationSnapshot().tick);
        break;
      }
      if (result.reason !== 'EXIT_OCCUPIED') throw new Error(`${scenarioId} sortie failed: ${result.reason}`);
      runtime.step();
      steps += 1;
    }
  }
  let rallyTick: number | null = null;
  if (useRally) {
    for (let index = 0; index < 240; index += 1) {
      runtime.step();
      steps += 1;
    }
    const rally = runtime.rally();
    if (!rally.accepted) throw new Error(`${scenarioId} rally failed: ${rally.reason}`);
    rallyTick = runtime.getPresentationSnapshot().tick;
  }
  for (; steps < 3_300; steps += 1) {
    runtime.step();
    if (runtime.getPresentationSnapshot().phase === 'RESULT') break;
  }
  const snapshot = runtime.getPresentationSnapshot();
  const events = runtime.getEvents().events;
  const count = (kind: string): number => events.filter((event) => event.kind === kind).length;
  const first = (kind: string): number | null => events.find((event) => event.kind === kind)?.timeSeconds ?? null;
  return {
    scenarioId,
    routeAssignments: ROLES.map((role, index) => ({ role, route: routes[index] })),
    sortieTicks,
    rallyTick,
    result: snapshot.result,
    finalPhase: snapshot.phase,
    core: snapshot.structures.find((structure) => structure.structureId === 'CORE_01'),
    tower: snapshot.structures.find((structure) => structure.structureId === 'TOWER_01'),
    playerSquadsAlive: snapshot.squads.filter((squad) => squad.faction === 'BLUE' && squad.alive).length,
    defenderSquadsAlive: snapshot.squads.filter((squad) => squad.faction === 'RED' && squad.alive).length,
    eventCounts: {
      sorties: count('SORTIE'),
      attacksStarted: count('ATTACK_STARTED'),
      squadHits: count('SQUAD_HIT'),
      squadDeaths: count('SQUAD_DIED'),
      routeResumed: count('ROUTE_RESUMED'),
      bridgeLocks: count('BRIDGE_LOCK_ACQUIRED'),
      towerHits: count('TOWER_PROJECTILE_HIT'),
      structureHits: count('STRUCTURE_HIT'),
      rallyUsed: count('RALLY_USED'),
    },
    firstContactSeconds: first('ATTACK_STARTED'),
    firstRouteResumeSeconds: first('ROUTE_RESUMED'),
    firstCoreHitSeconds: first('STRUCTURE_HIT'),
    tasks: snapshot.tasks.map((task) => ({
      squadId: task.squadId,
      routeId: task.routeId,
      status: task.status,
      waypointIndex: task.waypointIndex,
      fullWaypointCount: task.fullWaypointCount,
      structureHitCount: task.structureHitCount,
    })),
  };
}
