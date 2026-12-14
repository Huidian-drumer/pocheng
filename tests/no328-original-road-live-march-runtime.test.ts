import { describe, expect, it } from 'vitest';
import contractJson from '../config/maps/NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json';
import type { GameplayRole } from '../src/game/g1/types';
import { NO328OriginalRoadLiveMarchRuntime } from '../src/game/no328-road-live-march/NO328OriginalRoadLiveMarchRuntime';
import { ROAD_LIVE_MARCH_RULES_BUILD_HASH } from '../src/game/no328-road-live-march/NO328OriginalRoadLiveMarchBuildIdentity';
import type { RoadLiveMarchUiRouteId } from '../src/game/no328-road-live-march/types';
import { loadRoadCorridorContract } from '../src/game/no328-road-corridor/RoadCorridorContract';

const contract = loadRoadCorridorContract(contractJson);

describe('NO328 original-road live combat runtime', () => {
  it('keeps the frozen road/environment identity while enabling one authoritative battle', () => {
    const runtime = new NO328OriginalRoadLiveMarchRuntime();
    const snapshot = runtime.getPresentationSnapshot();
    expect(snapshot.modeId).toBe('NO328_ORIGINAL_ROAD_LIVE_MARCH_V1');
    expect(snapshot.configVersion).toBe('1.1.0');
    expect(snapshot.contractHash).toBe(contract.contractHash);
    expect(snapshot.mapHash).toBe(contract.contractHash);
    expect(snapshot.rulesBuildHash).toBe(ROAD_LIVE_MARCH_RULES_BUILD_HASH);
    expect(snapshot.fixedStepSeconds).toBe(0.05);
    expect(snapshot.visibleEnemyUnits.length).toBeGreaterThan(0);
    expect(snapshot.squads.filter((squad) => squad.faction === 'RED')).toHaveLength(4);
    expect(snapshot.structures.map((structure) => structure.structureId)).toEqual(['TOWER_01', 'CORE_01']);
    expect(snapshot.result).toBeNull();
    expect(snapshot.derivedNavigation.appendedFootprintCount).toBe(2);
  });

  it.each(['MAIN', 'FLANK'] as const)(
    'runs one %s squad from the shared base into real contact without bypassing its frozen route',
    (route) => {
      const runtime = new NO328OriginalRoadLiveMarchRuntime();
      deploy(runtime, 'shield', route);
      const observed = stepCollect(runtime, 2_000, (snapshot, kinds) =>
        kinds.has('ATTACK_STARTED') && kinds.has('SQUAD_HIT')
          && snapshot.tasks.some((task) => task.routeId === route && task.waypointIndex > 2));
      expect(observed.eventKinds).toContain('ATTACK_STARTED');
      expect(observed.eventKinds).toContain('SQUAD_HIT');
      expect(observed.snapshot.tasks[0].status).not.toBe('BLOCKED');
    },
  );

  it('rejects an occupied shared exit atomically without consuming the player roster', () => {
    const runtime = new NO328OriginalRoadLiveMarchRuntime();
    deploy(runtime, 'shield', 'MAIN');
    runtime.selectRole('infantry');
    const before = runtime.getPresentationSnapshot().reserveRoster.length;
    expect(runtime.sortie()).toMatchObject({ accepted: false, reason: 'EXIT_OCCUPIED' });
    expect(runtime.getPresentationSnapshot().reserveRoster).toHaveLength(before);
    expect(sortieWhenExitClears(runtime).accepted).toBe(true);
    expect(runtime.getPresentationSnapshot().reserveRoster).toHaveLength(before - 1);
  });

  it('serializes the real bridge span while multiple squads continue toward battle', () => {
    const runtime = new NO328OriginalRoadLiveMarchRuntime();
    deploy(runtime, 'shield', 'MAIN');
    deployAfterExit(runtime, 'infantry', 'MAIN');
    let maximumLocks = 0;
    let waited = false;
    const observed = stepCollect(runtime, 4_000, (snapshot, kinds) => {
      maximumLocks = Math.max(maximumLocks, snapshot.bridgeLocks.length);
      waited ||= snapshot.tasks.some((task) => task.status === 'WAITING_FOR_BRIDGE');
      return kinds.has('BRIDGE_LOCK_ACQUIRED') && kinds.has('BRIDGE_LOCK_RELEASED')
        && snapshot.tasks.every((task) => task.waypointIndex > 8 || task.status === 'DEAD');
    });
    expect(maximumLocks).toBeLessThanOrEqual(1);
    expect(waited || observed.eventKinds.includes('BRIDGE_WAIT_STARTED')).toBe(true);
  });

  it('lets core damage start while the optional defense tower remains alive', () => {
    const runtime = new NO328OriginalRoadLiveMarchRuntime();
    deploySix(runtime, ['MAIN', 'FLANK', 'MAIN', 'FLANK', 'MAIN', 'FLANK']);
    const observed = stepCollect(runtime, 3_000, (snapshot, kinds) =>
      kinds.has('STRUCTURE_HIT')
        && snapshot.structures.find((structure) => structure.structureId === 'TOWER_01')?.status === 'ACTIVE');
    expect(observed.eventKinds).toContain('CONTRACT_GOAL_REACHED');
    expect(observed.eventKinds).toContain('STRUCTURE_STATION_ASSIGNED');
    expect(observed.snapshot.structures.find((structure) => structure.structureId === 'TOWER_01')?.status).toBe('ACTIVE');
    expect(observed.snapshot.structures.find((structure) => structure.structureId === 'CORE_01')?.hp).toBeLessThan(1440);
  }, 30_000);

  it('completes base sortie, roads, combat, route recovery, structure attack and result', () => {
    const runtime = new NO328OriginalRoadLiveMarchRuntime();
    deploySix(runtime, ['MAIN', 'MAIN', 'FLANK', 'FLANK', 'MAIN', 'FLANK']);
    expect(runtime.rally()).toMatchObject({ accepted: true, reason: 'OK', acceptedSquadCount: 6 });
    const observed = stepCollect(runtime, 3_200, (snapshot) => snapshot.phase === 'RESULT');
    expect(observed.eventKinds).toContain('ATTACK_STARTED');
    expect(observed.eventKinds).toContain('ROUTE_RESUMED');
    expect(observed.eventKinds).toContain('CONTRACT_GOAL_REACHED');
    expect(observed.eventKinds).toContain('STRUCTURE_HIT');
    expect(observed.eventKinds).toContain('RESULT');
    expect(observed.snapshot.result).not.toBeNull();
    expect(observed.snapshot.commandState.rallyRemaining).toBe(0);
    expect(observed.snapshot.tasks.every((task) => task.status !== 'BLOCKED')).toBe(true);
  }, 30_000);

  it('restart releases route, combat and structure reservations', () => {
    const runtime = new NO328OriginalRoadLiveMarchRuntime();
    deploy(runtime, 'archer', 'FLANK');
    stepCollect(runtime, 600, (_snapshot, kinds) => kinds.has('ATTACK_STARTED'));
    const restarted = runtime.restart();
    expect(restarted.phase).toBe('PREPARATION');
    expect(restarted.squads.filter((squad) => squad.faction === 'BLUE')).toEqual([]);
    expect(restarted.squads.filter((squad) => squad.faction === 'RED')).toHaveLength(4);
    expect(restarted.tasks).toEqual([]);
    expect(restarted.bridgeLocks).toEqual([]);
    expect(restarted.reserveRoster).toHaveLength(6);
    expect(restarted.commandState.rallyRemaining).toBe(1);
    expect(restarted.structures.every((structure) => structure.status === 'ACTIVE')).toBe(true);
  });
});

function deploy(runtime: NO328OriginalRoadLiveMarchRuntime, role: GameplayRole, route: RoadLiveMarchUiRouteId): void {
  expect(runtime.selectRole(role).accepted).toBe(true);
  if (runtime.getPresentationSnapshot().selectedRoute !== route) expect(runtime.selectRoute(route).accepted).toBe(true);
  expect(runtime.sortie().accepted).toBe(true);
}

function deployAfterExit(runtime: NO328OriginalRoadLiveMarchRuntime, role: GameplayRole, route: RoadLiveMarchUiRouteId): void {
  expect(runtime.selectRole(role).accepted).toBe(true);
  if (runtime.getPresentationSnapshot().selectedRoute !== route) expect(runtime.selectRoute(route).accepted).toBe(true);
  expect(sortieWhenExitClears(runtime).accepted).toBe(true);
}

function deploySix(runtime: NO328OriginalRoadLiveMarchRuntime, routes: readonly RoadLiveMarchUiRouteId[]): void {
  const roles: readonly GameplayRole[] = ['shield', 'infantry', 'archer', 'spearman', 'infantry', 'archer'];
  roles.forEach((role, index) => deployAfterExit(runtime, role, routes[index]));
}

function sortieWhenExitClears(runtime: NO328OriginalRoadLiveMarchRuntime) {
  for (let ticks = 0; ticks < 2_000; ticks += 1) {
    const result = runtime.sortie();
    if (result.accepted) return result;
    expect(result.reason).toBe('EXIT_OCCUPIED');
    runtime.step();
  }
  throw new Error('Shared exit did not clear within 2,000 fixed steps.');
}

function stepCollect(
  runtime: NO328OriginalRoadLiveMarchRuntime,
  maximumTicks: number,
  predicate: (snapshot: ReturnType<NO328OriginalRoadLiveMarchRuntime['getPresentationSnapshot']>, eventKinds: ReadonlySet<string>) => boolean,
) {
  const eventKinds = new Set<string>();
  for (let ticks = 0; ticks < maximumTicks; ticks += 1) {
    runtime.step();
    for (const event of runtime.getEvents().events) eventKinds.add(event.kind);
    const snapshot = runtime.getPresentationSnapshot();
    const blocked = snapshot.tasks.find((task) => task.status === 'BLOCKED');
    if (blocked) throw new Error(`Task ${blocked.squadId} blocked: ${blocked.waitReason}`);
    if (predicate(snapshot, eventKinds)) return { snapshot, eventKinds: [...eventKinds] };
  }
  const snapshot = runtime.getPresentationSnapshot();
  throw new Error(`Runtime did not reach expected state within ${maximumTicks} ticks; phase=${snapshot.phase}; result=${snapshot.result?.reason ?? 'none'}; tasks=${snapshot.tasks.map((task) => `${task.squadId}:${task.status}:${task.waypointIndex}`).join(',')}`);
}
