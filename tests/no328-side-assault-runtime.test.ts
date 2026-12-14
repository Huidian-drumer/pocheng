import { describe, expect, it } from 'vitest';
import { NO328_SIDE_ASSAULT_S0 } from '../src/game/side-assault/SideAssaultConfig';
import { NO328_SIDE_ASSAULT_MAP } from '../src/game/side-assault/SideAssaultMap';
import { SideAssaultRuntime } from '../src/game/side-assault/SideAssaultRuntime';
import type {
  SideAssaultConfig,
  SideAssaultMapBindingDefinition,
  SideAssaultRouteId,
  SideAssaultRuntimeMap,
} from '../src/game/side-assault/types';

describe('NO328 Side Assault sibling runtime', () => {
  it('sorties from a selected camp route without exposing world placement', () => {
    const runtime = new SideAssaultRuntime();
    expect(runtime.getSnapshot()).toMatchObject({
      modeId: 'SIDE_ASSAULT_MODE_V1',
      phase: 'PREPARATION',
      fixedStepSeconds: 0.05,
      selectedRole: null,
      selectedRoute: null,
    });
    expect(() => runtime.step(0.1)).toThrow(/fixed 50ms/i);
    expect(runtime.startEarly()).toBe(true);
    expect(runtime.selectRole('infantry')).toMatchObject({ accepted: true, reason: 'OK' });
    expect(runtime.selectRoute('MAIN')).toMatchObject({ accepted: true, reason: 'OK' });
    const result = runtime.sortie();
    expect(result).toMatchObject({ accepted: true, reason: 'OK', squadId: 'blue-infantry-1' });
    const snapshot = runtime.getPresentationSnapshot();
    expect(snapshot.activeDeploymentZones).toEqual([]);
    expect(snapshot.tasks[0]).toMatchObject({
      squadId: 'blue-infantry-1',
      command: 'ADVANCE',
      routeId: 'MAIN',
      targetStructureId: 'CORE_01',
    });
    expect((runtime as unknown as { deploySelectedAt?: unknown }).deploySelectedAt).toBeUndefined();
  });

  it('accepts a direct core attack while the tower remains active', () => {
    const runtime = new SideAssaultRuntime();
    sortie(runtime, 'shield', 'MAIN');
    const result = runtime.issueCommand({ kind: 'ADVANCE' });
    const snapshot = runtime.getSnapshot();
    expect(result).toMatchObject({ accepted: true, reason: 'OK', acceptedSquadCount: 1 });
    expect(structure(snapshot, 'TOWER_01').status).toBe('ACTIVE');
    expect(snapshot.tasks[0]).toMatchObject({ command: 'ADVANCE', targetStructureId: 'CORE_01' });
    expect(events(runtime, 'COMMAND').at(-1)?.details).toMatchObject({
      command: 'ADVANCE',
      coreAttackAllowedWhileTowerActive: true,
    });
  });

  it('reaches the cross-connector source stage before turning from camp', () => {
    const runtime = new SideAssaultRuntime({ config: quietLongConfig() });
    sortie(runtime, 'shield', 'MAIN');
    expect(runtime.issueCommand({ kind: 'TURN', routeId: 'FLANK' })).toMatchObject({
      accepted: true,
      reason: 'OK',
    });
    expect(runtime.getSnapshot().tasks[0]).toMatchObject({
      routeId: 'MAIN',
      targetRouteId: 'FLANK',
      connectorId: 'MAIN_CONNECTOR_0',
      targetStructureId: 'CORE_01',
    });
    expect(events(runtime, 'ROUTE_CONNECTOR_ENTERED').some((event) =>
      event.details?.connectorId === 'MAIN_TO_FLANK_CROSS')).toBe(false);
    stepUntil(runtime, () => events(runtime, 'ROUTE_CONNECTOR_ENTERED').some((event) =>
      event.details?.connectorId === 'MAIN_TO_FLANK_CROSS'), 700);
    const sourceReached = events(runtime, 'ROUTE_STAGE_REACHED').find((event) =>
      event.details?.stageId === 'MAIN_UPPER_MID');
    const crossEntered = events(runtime, 'ROUTE_CONNECTOR_ENTERED').find((event) =>
      event.details?.connectorId === 'MAIN_TO_FLANK_CROSS');
    expect(sourceReached).toBeDefined();
    expect(crossEntered!.sequence).toBeGreaterThan(sourceReached!.sequence);
    stepUntil(runtime, () => runtime.getSnapshot().tasks[0]?.routeId === 'FLANK', 600);
    expect(runtime.getSnapshot().tasks[0]).toMatchObject({ routeId: 'FLANK', targetRouteId: null });
  });

  it('returns along the current route to the cross-connector source when turning from the core front', () => {
    const runtime = new SideAssaultRuntime({ map: isolatedDefendersMap(), config: quietLongConfig() });
    sortie(runtime, 'shield', 'MAIN');
    stepUntil(runtime, () => runtime.getSnapshot().tasks[0]?.stageIndex === 4, 1_200);
    const sequenceBeforeTurn = runtime.getEvents(0).latestSequence;
    expect(runtime.issueCommand({ kind: 'TURN', routeId: 'FLANK' })).toMatchObject({ accepted: true });
    expect(runtime.getSnapshot().tasks[0]).toMatchObject({
      routeId: 'MAIN',
      targetRouteId: 'FLANK',
      connectorId: 'MAIN_CONNECTOR_3',
      targetStructureId: 'CORE_01',
    });
    expect(events(runtime, 'ROUTE_CONNECTOR_ENTERED').filter((event) =>
      event.sequence > sequenceBeforeTurn && event.details?.connectorId === 'MAIN_TO_FLANK_CROSS')).toEqual([]);
    stepUntil(runtime, () => events(runtime, 'ROUTE_CONNECTOR_ENTERED').some((event) =>
      event.sequence > sequenceBeforeTurn && event.details?.connectorId === 'MAIN_TO_FLANK_CROSS'), 1_000);
    const sourceReached = [...events(runtime, 'ROUTE_STAGE_REACHED')].reverse().find((event) =>
      event.sequence > sequenceBeforeTurn && event.details?.stageId === 'MAIN_UPPER_MID');
    const crossEntered = events(runtime, 'ROUTE_CONNECTOR_ENTERED').find((event) =>
      event.sequence > sequenceBeforeTurn && event.details?.connectorId === 'MAIN_TO_FLANK_CROSS');
    expect(sourceReached).toBeDefined();
    expect(crossEntered!.sequence).toBeGreaterThan(sourceReached!.sequence);
  });

  it('restores the core objective and continues after rally then turn', () => {
    const runtime = new SideAssaultRuntime({ map: isolatedDefendersMap(), config: quietLongConfig() });
    sortie(runtime, 'shield', 'MAIN');
    expect(runtime.issueCommand({ kind: 'RALLY', point: { x: 300, y: 400 } })).toMatchObject({ accepted: true });
    stepUntil(runtime, () => runtime.getSnapshot().tasks[0]?.status === 'HOLDING', 500);
    expect(runtime.issueCommand({ kind: 'TURN', routeId: 'FLANK' })).toMatchObject({ accepted: true });
    expect(runtime.getSnapshot().tasks[0]).toMatchObject({
      command: 'TURN',
      targetStructureId: 'CORE_01',
      rallyPoint: null,
    });
    stepUntil(runtime, () => runtime.getSnapshot().tasks[0]?.routeId === 'FLANK', 900);
    stepUntil(runtime, () => (runtime.getSnapshot().tasks[0]?.stageIndex ?? 0) >= 3, 700);
    expect(runtime.getSnapshot().tasks[0]).toMatchObject({
      routeId: 'FLANK',
      targetStructureId: 'CORE_01',
    });
  });

  it('reports the immutable G1 spawn rally during retreat and restores the core objective on turn', () => {
    const runtime = new SideAssaultRuntime({ map: isolatedDefendersMap(), config: quietLongConfig() });
    sortie(runtime, 'shield', 'MAIN');
    step(runtime, 40);
    const immutableRally = squad(runtime.getSnapshot(), 'blue-shield-1').rally;
    expect(runtime.issueCommand({ kind: 'RETREAT' })).toMatchObject({ accepted: true });
    expect(runtime.getSnapshot().tasks[0]?.rallyPoint).toEqual(immutableRally);
    expect(runtime.getSnapshot().tasks[0]?.rallyPoint).not.toEqual(NO328_SIDE_ASSAULT_MAP.binding.sortieCamps.MAIN.center);
    stepUntil(runtime, () => runtime.getSnapshot().tasks[0]?.status === 'HOLDING', 500);
    expect(runtime.issueCommand({ kind: 'TURN', routeId: 'FLANK' })).toMatchObject({ accepted: true });
    expect(runtime.getSnapshot().tasks[0]).toMatchObject({
      command: 'TURN',
      targetStructureId: 'CORE_01',
      rallyPoint: null,
    });
    stepUntil(runtime, () => runtime.getSnapshot().tasks[0]?.routeId === 'FLANK', 900);
    stepUntil(runtime, () => (runtime.getSnapshot().tasks[0]?.stageIndex ?? 0) >= 3, 700);
    expect(runtime.getSnapshot().tasks[0]?.targetStructureId).toBe('CORE_01');
  });

  it('keeps deterministic authoritative lanes distinct on the same route and separates both fronts', () => {
    const runtime = new SideAssaultRuntime({ config: quietLongConfig() });
    runtime.startEarly();
    runtime.selectRole('infantry');
    runtime.selectRoute('MAIN');
    expect(runtime.sortie().accepted).toBe(true);
    expect(runtime.sortie().accepted).toBe(true);
    runtime.selectRole('spearman');
    runtime.selectRoute('FLANK');
    expect(runtime.sortie().accepted).toBe(true);
    step(runtime, 100);
    const snapshot = runtime.getSnapshot();
    const first = squad(snapshot, 'blue-infantry-1');
    const second = squad(snapshot, 'blue-infantry-2');
    const flank = squad(snapshot, 'blue-spearman-1');
    expect(distance(first.position, second.position)).toBeGreaterThan(10);
    expect(Math.abs(first.position.y - flank.position.y)).toBeGreaterThan(100);
    expect(snapshot.tasks.find((task) => task.squadId === first.squadId)?.laneOffset)
      .not.toBe(snapshot.tasks.find((task) => task.squadId === second.squadId)?.laneOffset);
  });

  it.each(['MAIN', 'FLANK'] as const)(
    'auto-engages, records real squad death, then resumes the %s connector plan',
    (routeId) => {
      const runtime = new SideAssaultRuntime({
        map: encounterMap(routeId),
        config: lethalEncounterConfig(),
      });
      runtime.startEarly();
      runtime.selectRole('infantry');
      runtime.selectRoute(routeId);
      expect(runtime.sortie().accepted).toBe(true);
      expect(runtime.sortie().accepted).toBe(true);
      const redId = 'red-infantry-front';
      stepUntil(runtime, () => !squad(runtime.getSnapshot(), redId).alive, 700);
      const deathSnapshot = runtime.getSnapshot();
      expect(squad(deathSnapshot, redId).alive).toBe(false);
      expect(events(runtime, 'ATTACK_STARTED').some((event) =>
        event.details?.source === 'bounded-local-engagement')).toBe(true);
      expect(events(runtime, 'SQUAD_DIED').some((event) => event.squadId === redId)).toBe(true);
      const progressAtDeath = Math.max(...deathSnapshot.tasks.map((task) => task.stageIndex));
      const xAtDeath = Math.max(...deathSnapshot.tasks.map((task) => task.actualPosition.x));
      step(runtime, 180);
      const resumed = runtime.getSnapshot();
      expect(resumed.tasks.some((task) => task.temporaryTargetSquadId === null
        && task.status !== 'PURSUING')).toBe(true);
      expect(Math.max(...resumed.tasks.map((task) => task.stageIndex)) > progressAtDeath
        || Math.max(...resumed.tasks.map((task) => task.actualPosition.x)) > xAtDeath + 20).toBe(true);
    },
  );

  it('launches and resolves a real tower projectile on the main approach', () => {
    const runtime = new SideAssaultRuntime({ config: longDefaultConfig() });
    sortie(runtime, 'shield', 'MAIN');
    stepUntil(runtime, () => events(runtime, 'TOWER_PROJECTILE_HIT').length > 0, 800);
    const launches = events(runtime, 'TOWER_PROJECTILE_LAUNCHED');
    const hits = events(runtime, 'TOWER_PROJECTILE_HIT');
    expect(launches.length).toBeGreaterThan(0);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].attackId).toBe(launches[0].attackId);
    expect(hits[0].details?.damage).toBeCloseTo(NO328_SIDE_ASSAULT_S0.tower.resolvedDamage, 10);
  });

  it('wins through a completed main-to-flank turn while the defensive tower remains active', () => {
    const runtime = new SideAssaultRuntime();
    runtime.startEarly();

    runtime.selectRole('shield');
    runtime.selectRoute('MAIN');
    expect(runtime.sortie()).toMatchObject({ accepted: true, squadId: 'blue-shield-1' });

    runtime.selectRole('infantry');
    runtime.selectRoute('FLANK');
    expect(runtime.sortie()).toMatchObject({ accepted: true, squadId: 'blue-infantry-1' });
    expect(runtime.sortie()).toMatchObject({ accepted: true, squadId: 'blue-infantry-2' });
    runtime.selectRole('spearman');
    expect(runtime.sortie()).toMatchObject({ accepted: true, squadId: 'blue-spearman-1' });
    runtime.selectRole('archer');
    expect(runtime.sortie()).toMatchObject({ accepted: true, squadId: 'blue-archer-1' });
    expect(runtime.sortie()).toMatchObject({ accepted: true, squadId: 'blue-archer-2' });

    stepUntil(runtime, () => events(runtime, 'TOWER_PROJECTILE_LAUNCHED').some((event) =>
      event.targetSquadId === 'blue-shield-1'), 1_000);
    expect(runtime.issueCommand({ kind: 'TURN', routeId: 'FLANK' })).toMatchObject({
      accepted: true,
      acceptedSquadCount: 1,
    });
    stepUntil(runtime, () => events(runtime, 'ROUTE_STAGE_REACHED').some((event) =>
      event.squadId === 'blue-shield-1'
      && event.routeId === 'FLANK'
      && event.details?.stageId === 'FLANK_LOWER_MID'), 1_000);
    expect(events(runtime, 'TOWER_PROJECTILE_LAUNCHED').filter((event) =>
      event.targetSquadId === 'blue-shield-1').length).toBeGreaterThan(0);
    expect(runtime.issueCommand({ kind: 'ADVANCE' })).toMatchObject({ accepted: true });
    stepUntil(runtime, () => runtime.getSnapshot().phase === 'RESULT', 3_000);

    const snapshot = runtime.getSnapshot();
    expect(snapshot.result).toMatchObject({ reason: 'CORE_DESTROYED', towerStatus: 'ACTIVE' });
    expect(structure(snapshot, 'CORE_01')).toMatchObject({ hp: 0, status: 'DESTROYED' });
    expect(structure(snapshot, 'TOWER_01')).toMatchObject({ hp: 960, status: 'ACTIVE' });
  }, 20_000);

  it('restarts with route, command, frontage, projectile and roster state clean', () => {
    const runtime = new SideAssaultRuntime();
    sortie(runtime, 'infantry', 'MAIN');
    runtime.issueCommand({ kind: 'RALLY', point: { x: 300, y: 400 } });
    const oldMatchId = runtime.getSnapshot().matchId;
    const restarted = runtime.restart();
    expect(restarted.matchId).not.toBe(oldMatchId);
    expect(restarted).toMatchObject({
      phase: 'PREPARATION',
      tick: 0,
      selectedRole: null,
      selectedRoute: null,
      isDeployed: false,
      commandState: { lastCommand: null, rallyRemaining: 1 },
    });
    expect(restarted.tasks).toEqual([]);
    expect(restarted.pendingProjectiles).toEqual([]);
    expect(restarted.reserveRoster).toHaveLength(6);
  });
});

function sortie(runtime: SideAssaultRuntime, role: 'infantry' | 'spearman' | 'archer' | 'shield', route: SideAssaultRouteId): void {
  runtime.startEarly();
  runtime.selectRole(role);
  runtime.selectRoute(route);
  expect(runtime.sortie()).toMatchObject({ accepted: true, reason: 'OK' });
}

function quietLongConfig(): SideAssaultConfig {
  return {
    ...NO328_SIDE_ASSAULT_S0,
    combatSeconds: 300,
    tower: {
      ...NO328_SIDE_ASSAULT_S0.tower,
      baseDamage: 1,
      resolvedDamage: NO328_SIDE_ASSAULT_S0.ordinaryDamageMultiplier,
    },
  };
}

function longDefaultConfig(): SideAssaultConfig {
  return {
    ...NO328_SIDE_ASSAULT_S0,
    combatSeconds: 300,
  };
}

function lethalEncounterConfig(): SideAssaultConfig {
  return {
    ...NO328_SIDE_ASSAULT_S0,
    combatSeconds: 300,
    ordinaryDamageMultiplier: 10,
    pursuit: {
      maxTicks: 100,
      maxDistanceFromOrigin: 200,
    },
    tower: {
      ...NO328_SIDE_ASSAULT_S0.tower,
      range: 1,
      baseDamage: 0,
      resolvedDamage: 0,
    },
  };
}

function encounterMap(routeId: SideAssaultRouteId): SideAssaultRuntimeMap {
  const binding = structuredClone(NO328_SIDE_ASSAULT_MAP.binding) as unknown as {
    defenderAnchors: Record<'GARRISON_FRONT' | 'GARRISON_CORE' | 'RESERVE_ANCHOR', { x: number; y: number }>;
  };
  binding.defenderAnchors.GARRISON_FRONT = routeId === 'MAIN' ? { x: 300, y: 430 } : { x: 300, y: 680 };
  binding.defenderAnchors.GARRISON_CORE = { x: 1_020, y: 550 };
  binding.defenderAnchors.RESERVE_ANCHOR = routeId === 'MAIN' ? { x: 980, y: 760 } : { x: 980, y: 340 };
  return {
    binding: binding as unknown as Readonly<SideAssaultMapBindingDefinition>,
    navigation: NO328_SIDE_ASSAULT_MAP.navigation,
  };
}

function isolatedDefendersMap(): SideAssaultRuntimeMap {
  const binding = structuredClone(NO328_SIDE_ASSAULT_MAP.binding) as unknown as {
    defenderAnchors: Record<'GARRISON_FRONT' | 'GARRISON_CORE' | 'RESERVE_ANCHOR', { x: number; y: number }>;
  };
  binding.defenderAnchors.GARRISON_FRONT = { x: 1_080, y: 840 };
  binding.defenderAnchors.GARRISON_CORE = { x: 1_110, y: 840 };
  binding.defenderAnchors.RESERVE_ANCHOR = { x: 1_140, y: 840 };
  return {
    binding: binding as unknown as Readonly<SideAssaultMapBindingDefinition>,
    navigation: NO328_SIDE_ASSAULT_MAP.navigation,
  };
}

function structure(snapshot: ReturnType<SideAssaultRuntime['getSnapshot']>, id: 'TOWER_01' | 'CORE_01') {
  const found = snapshot.structures.find((candidate) => candidate.structureId === id);
  if (!found) throw new Error(`Missing ${id}.`);
  return found;
}

function squad(snapshot: ReturnType<SideAssaultRuntime['getSnapshot']>, id: string) {
  const found = snapshot.squads.find((candidate) => candidate.squadId === id);
  if (!found) throw new Error(`Missing ${id}.`);
  return found;
}

function events(runtime: SideAssaultRuntime, kind: ReturnType<SideAssaultRuntime['getEvents']>['events'][number]['kind']) {
  return runtime.getEvents(0).events.filter((event) => event.kind === kind);
}

function distance(left: { x: number; y: number }, right: { x: number; y: number }): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function step(runtime: SideAssaultRuntime, count: number): void {
  for (let index = 0; index < count; index += 1) runtime.step();
}

function stepUntil(runtime: SideAssaultRuntime, predicate: () => boolean, maximum: number): void {
  for (let index = 0; index < maximum && !predicate(); index += 1) runtime.step();
  expect(predicate()).toBe(true);
}
