import { describe, expect, it } from 'vitest';
import { DeploymentBattleSession } from '../src/game/g4/DeploymentBattleSession';
import { LEGACY_FRONTIER_VILLAGE_LAYOUT_ID } from '../src/game/g2/FrontierVillageMap';
import type { GroundObstacle } from '../src/game/g1/groundNavigation';
import { G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import { NO328_BREAKTHROUGH_B0 } from '../src/game/breakthrough/BreakthroughB0Config';
import { NO328_BREAKTHROUGH_MAP } from '../src/game/breakthrough/BreakthroughMap';
import {
  BreakthroughRuntime,
  resolveBreakthroughResultReason,
  shouldEndLocalPursuit,
} from '../src/game/breakthrough/BreakthroughRuntime';
import type {
  BreakthroughB0Config,
  BreakthroughMapBindingDefinition,
  BreakthroughRuntimeMap,
} from '../src/game/breakthrough/types';
import type { GameplayRole, Point } from '../src/game/g1/types';

describe('NO328 Breakthrough tower fixed-step contract', () => {
  it('uses the structure boundary for inclusive range and excludes the next representable outside case', () => {
    const exact = runtimeWithMainCenter({ x: 46.55, y: 200 });
    startAndDeploy(exact, 'infantry', { x: 46.55, y: 200 });
    exact.step();
    expect(eventsOf(exact, 'TOWER_PROJECTILE_LAUNCHED')).toHaveLength(1);

    const outside = runtimeWithMainCenter({ x: 46.54, y: 200 });
    startAndDeploy(outside, 'infantry', { x: 46.54, y: 200 });
    outside.step();
    expect(eventsOf(outside, 'TOWER_PROJECTILE_LAUNCHED')).toHaveLength(0);
  });

  it('launches once, waits exactly six ticks, applies shared damage once, and preserves the 30-tick cooldown', () => {
    const runtime = new BreakthroughRuntime({ map: createRuntimeMap() });
    startAndDeploy(runtime, 'infantry', { x: 100, y: 200 });
    const initialHp = playerSquad(runtime).hp;

    runtime.step(); // launch tick 1, planned hit tick 7
    const launch = eventsOf(runtime, 'TOWER_PROJECTILE_LAUNCHED')[0];
    expect(launch.attackId).toBeTruthy();
    expect(launch.tick).toBe(1);
    expect(launch.details?.hitTick).toBe(7);
    step(runtime, 5);
    expect(playerSquad(runtime).hp).toBe(initialHp);
    runtime.step();
    expect(playerSquad(runtime).hp).toBeCloseTo(initialHp - 14.85, 8);
    expect(eventsOf(runtime, 'TOWER_PROJECTILE_HIT')).toHaveLength(1);
    expect(eventsOf(runtime, 'TOWER_PROJECTILE_HIT')[0].attackId).toBe(launch.attackId);

    step(runtime, 23); // through tick 30
    expect(eventsOf(runtime, 'TOWER_PROJECTILE_LAUNCHED')).toHaveLength(1);
    runtime.step(); // tick 31
    expect(eventsOf(runtime, 'TOWER_PROJECTILE_LAUNCHED').map((event) => event.tick)).toEqual([1, 31]);
  });

  it('lets a legally launched projectile hit after the tower dies and never launches again', () => {
    const lowTower = testConfig({ towerMaxHp: 1 });
    const runtime = new BreakthroughRuntime({
      map: createRuntimeMap({ mainCenter: { x: 219, y: 200 } }),
      config: lowTower,
    });
    startAndDeploy(runtime, 'infantry', { x: 219, y: 200 });
    runtime.step();
    const launch = eventsOf(runtime, 'TOWER_PROJECTILE_LAUNCHED')[0];
    expect(launch.tick).toBe(1);
    runtime.step();
    expect(structure(runtime, 'TOWER_01').status).toBe('DESTROYED');
    expect(runtime.getSnapshot().tasks[0].strategicTarget).toBe('CORE_01');
    step(runtime, 5);
    const hits = eventsOf(runtime, 'TOWER_PROJECTILE_HIT');
    expect(hits).toHaveLength(1);
    expect(hits[0].attackId).toBe(launch.attackId);
    step(runtime, 40);
    expect(eventsOf(runtime, 'TOWER_PROJECTILE_LAUNCHED')).toHaveLength(1);
  });

  it('cancels a fixed-target projectile when its target dies and never transfers that attackId', () => {
    const runtime = new BreakthroughRuntime({
      map: createRuntimeMap({ mainCenter: { x: 130, y: 200 }, frontAnchor: { x: 100, y: 200 } }),
      config: testConfig({ projectileFlightTicks: 250 }),
    });
    startAndDeploy(runtime, 'archer', { x: 130, y: 200 });
    runtime.step();
    const launch = eventsOf(runtime, 'TOWER_PROJECTILE_LAUNCHED')[0];
    expect(launch).toBeDefined();
    while (playerSquad(runtime).alive && runtime.getSnapshot().tick < 240) runtime.step();
    expect(playerSquad(runtime).alive).toBe(false);
    while (runtime.getSnapshot().tick < (launch.details?.hitTick as number)) runtime.step();
    const cancellation = eventsOf(runtime, 'TOWER_PROJECTILE_CANCELLED')
      .find((event) => event.attackId === launch.attackId);
    expect(cancellation).toMatchObject({
      attackId: launch.attackId,
      targetSquadId: 'blue-archer-1',
      details: { reason: 'TARGET_DEAD' },
    });
    expect(eventsOf(runtime, 'TOWER_PROJECTILE_HIT')
      .some((event) => event.attackId === launch.attackId)).toBe(false);
  });

  it('still hits the fixed target after it leaves tower range following a legal launch', () => {
    const runtime = new BreakthroughRuntime({
      map: createRuntimeMap({
        mainCenter: { x: 46.55, y: 200 },
        mainRadius: 20,
        coreStation: { x: 20, y: 200 },
        coreCenter: { x: 0, y: 200 },
      }),
    });
    startAndDeploy(runtime, 'infantry', { x: 46.55, y: 200 });
    runtime.step();
    const launch = eventsOf(runtime, 'TOWER_PROJECTILE_LAUNCHED')[0];
    const hpBefore = playerSquad(runtime).hp;
    expect(runtime.beginRallySelection().accepted).toBe(true);
    expect(runtime.chooseRallyTarget('CORE_01').accepted).toBe(true);
    step(runtime, 6);
    expect(playerSquad(runtime).position.x).toBeLessThan(34);
    expect(playerSquad(runtime).hp).toBeCloseTo(hpBefore - 14.85, 8);
    expect(eventsOf(runtime, 'TOWER_PROJECTILE_HIT')[0].attackId).toBe(launch.attackId);
  });

  it('retains a legal target, otherwise resolves nearest then stable id without cooldown reset', () => {
    const runtime = new BreakthroughRuntime({ map: createRuntimeMap({ mainRadius: 100 }) });
    runtime.startEarly();
    deploy(runtime, 'infantry', { x: 100, y: 180 });
    deploy(runtime, 'infantry', { x: 100, y: 220 });
    runtime.step();
    const launches = eventsOf(runtime, 'TOWER_PROJECTILE_LAUNCHED');
    expect(launches).toHaveLength(1);
    expect(launches[0].targetSquadId).toBe('blue-infantry-1');
    step(runtime, 29);
    expect(eventsOf(runtime, 'TOWER_PROJECTILE_LAUNCHED')).toHaveLength(1);
    runtime.step();
    expect(eventsOf(runtime, 'TOWER_PROJECTILE_LAUNCHED')[1].targetSquadId).toBe('blue-infantry-1');
  });

  it('keeps tower sight independent of living red squads while respecting its own range and blockers', () => {
    const noDefenderCombat = new BreakthroughRuntime({
      map: createRuntimeMap({ defenders: { x: 570, y: 360 } }),
    });
    startAndDeploy(noDefenderCombat, 'infantry', { x: 100, y: 200 });
    noDefenderCombat.step();
    expect(eventsOf(noDefenderCombat, 'TOWER_PROJECTILE_LAUNCHED')).toHaveLength(1);

    const rayBlocked = new BreakthroughRuntime({
      map: createRuntimeMap({
        extraObstacles: [{
          id: 'tower-ray-blocker',
          points: rectanglePoints(170, 175, 180, 225),
        }],
      }),
    });
    startAndDeploy(rayBlocked, 'infantry', { x: 100, y: 200 });
    rayBlocked.step();
    expect(eventsOf(rayBlocked, 'TOWER_PROJECTILE_LAUNCHED')).toHaveLength(0);
  });
});

describe('NO328 Breakthrough player task and result rules', () => {
  it('uses six tower stations and preserves stable waiting on the canonical narrow core frontage', () => {
    const runtime = new BreakthroughRuntime({ map: NO328_BREAKTHROUGH_MAP });
    runtime.startEarly();
    const deployments: readonly [GameplayRole, 'DEPLOY_MAIN' | 'DEPLOY_FLANK', Point][] = [
      ['infantry', 'DEPLOY_MAIN', { x: 480, y: 180 }],
      ['infantry', 'DEPLOY_MAIN', { x: 520, y: 180 }],
      ['spearman', 'DEPLOY_MAIN', { x: 500, y: 220 }],
      ['archer', 'DEPLOY_FLANK', { x: 170, y: 595 }],
      ['archer', 'DEPLOY_FLANK', { x: 210, y: 595 }],
      ['shield', 'DEPLOY_FLANK', { x: 190, y: 635 }],
    ];
    for (const [role, zoneId, position] of deployments) {
      if (runtime.getSnapshot().selectedRole !== role) {
        expect(runtime.selectDeploymentRole(role).accepted).toBe(true);
      }
      expect(runtime.deploySelectedAt(zoneId, position)).toMatchObject({ accepted: true, reason: 'OK' });
    }
    assertDistinctRoleFrontage(runtime, 'TOWER_01');
    expect(runtime.beginRallySelection().accepted).toBe(true);
    expect(runtime.chooseRallyTarget('CORE_01')).toMatchObject({ accepted: true, acceptedSquadCount: 6 });
    assertDistinctRoleFrontage(runtime, 'CORE_01', 4);
    const coreTasks = runtime.getSnapshot().tasks
      .filter((task) => task.strategicTarget === 'CORE_01')
      .sort((left, right) => left.squadId.localeCompare(right.squadId));
    const assigned = coreTasks.filter((task) => task.stationId !== null);
    const waiting = coreTasks.filter((task) => task.failureReason === 'ATTACK_STATION_OCCUPIED');
    expect(assigned.filter((task) => task.stationId?.includes(':RANGED:'))).toHaveLength(2);
    expect(assigned.filter((task) => task.stationId?.includes(':MELEE:'))).toHaveLength(2);
    expect(waiting.map((task) => task.squadId)).toEqual(['blue-shield-1', 'blue-spearman-1']);
    expect(waiting.every((task) => task.stationId === null && task.station === null)).toBe(true);
  }, 15_000);

  it('reserves distinct legal tower and core frontage, keeping archers behind melee squads', () => {
    const runtime = new BreakthroughRuntime({ map: createRuntimeMap({
      towerStations: [
        { x: 222, y: 200 }, { x: 250, y: 172 }, { x: 278, y: 200 }, { x: 250, y: 228 },
      ],
      coreStations: [
        { x: 392, y: 200 }, { x: 420, y: 172 }, { x: 448, y: 200 }, { x: 420, y: 228 },
      ],
    }) });
    runtime.startEarly();
    deployAll(runtime);

    assertDistinctRoleFrontage(runtime, 'TOWER_01');
    const towerAssignments = eventsOf(runtime, 'STRUCTURE_STATION_ASSIGNED')
      .filter((event) => event.structureId === 'TOWER_01');
    expect(towerAssignments).toHaveLength(6);

    expect(runtime.beginRallySelection().accepted).toBe(true);
    expect(runtime.chooseRallyTarget('CORE_01')).toMatchObject({
      accepted: true,
      acceptedSquadCount: 6,
    });
    assertDistinctRoleFrontage(runtime, 'CORE_01');
    expect(eventsOf(runtime, 'STRUCTURE_STATION_RELEASED')
      .filter((event) => event.details?.reason === 'TARGET_CHANGED')).toHaveLength(6);
    expect(runtime.getPresentationSnapshot().rally.squadTasks.every((task) =>
      task.stationId !== null && task.station !== null && !task.waitingForStation)).toBe(true);
  });

  it('uses stable squad/candidate arbitration across independent runs and restart', () => {
    const map = () => createRuntimeMap({
      towerStations: [
        { x: 222, y: 200 }, { x: 250, y: 172 }, { x: 278, y: 200 }, { x: 250, y: 228 },
      ],
      coreStations: [
        { x: 392, y: 200 }, { x: 420, y: 172 }, { x: 448, y: 200 }, { x: 420, y: 228 },
      ],
    });
    const first = new BreakthroughRuntime({ map: map() });
    const second = new BreakthroughRuntime({ map: map() });
    const collect = (runtime: BreakthroughRuntime) => {
      runtime.startEarly();
      deployAll(runtime);
      runtime.beginRallySelection();
      expect(runtime.chooseRallyTarget('CORE_01').accepted).toBe(true);
      return runtime.getSnapshot().tasks
        .map((task) => ({ squadId: task.squadId, stationId: task.stationId, station: task.station }))
        .sort((left, right) => left.squadId.localeCompare(right.squadId));
    };
    const expected = collect(first);
    expect(collect(second)).toEqual(expected);
    first.restart();
    expect(collect(first)).toEqual(expected);
  });

  it('keeps the real C-rally core frontage live after every defender dies', () => {
    const runtime = new BreakthroughRuntime({ map: NO328_BREAKTHROUGH_MAP });
    runtime.startEarly();
    const deployments: readonly [GameplayRole, 'DEPLOY_MAIN' | 'DEPLOY_FLANK', Point, number][] = [
      ['shield', 'DEPLOY_MAIN', { x: 500.8, y: 198.2 }, 20],
      ['archer', 'DEPLOY_MAIN', { x: 530.8, y: 198.2 }, 20],
      ['infantry', 'DEPLOY_MAIN', { x: 485.8, y: 224.181 }, 20],
      ['spearman', 'DEPLOY_FLANK', { x: 189.1, y: 611.9 }, 20],
      ['archer', 'DEPLOY_FLANK', { x: 219.1, y: 611.9 }, 20],
      ['infantry', 'DEPLOY_FLANK', { x: 204.1, y: 637.881 }, 24],
    ];
    for (const [role, zoneId, position, ticksAfter] of deployments) {
      expect(runtime.selectDeploymentRole(role).accepted).toBe(true);
      expect(runtime.deploySelectedAt(zoneId, position)).toMatchObject({ accepted: true, reason: 'OK' });
      step(runtime, ticksAfter);
    }
    expect(runtime.beginRallySelection().accepted).toBe(true);
    expect(runtime.chooseRallyTarget('CORE_01')).toMatchObject({ accepted: true, acceptedSquadCount: 6 });

    let allDefendersDeadTick: number | null = null;
    let firstCoreHitAfterDefenders = Infinity;
    let maxArrivedMelee = 0;
    let maxArrivedRanged = 0;
    let sawWaitingPosition = false;
    for (let index = 0; index < 2_800 && runtime.getSnapshot().phase !== 'RESULT'; index += 1) {
      runtime.step();
      const snapshot = runtime.getSnapshot();
      if (allDefendersDeadTick === null
        && snapshot.squads.filter((squad) => squad.faction === 'RED' && squad.alive).length === 0) {
        allDefendersDeadTick = snapshot.tick;
      }
      const arrived = snapshot.tasks.filter((task) => task.station
        && distanceBetween(task.actualPosition, task.station) <= 2.000001);
      maxArrivedMelee = Math.max(maxArrivedMelee,
        arrived.filter((task) => task.stationFormationLayer === 'MELEE_FRONT').length);
      maxArrivedRanged = Math.max(maxArrivedRanged,
        arrived.filter((task) => task.stationFormationLayer === 'RANGED_REAR').length);
      sawWaitingPosition ||= snapshot.tasks.some((task) => task.waitingSinceTick !== null
        && task.waitingPosition !== null);
      if (allDefendersDeadTick !== null
        && eventsOf(runtime, 'STRUCTURE_HIT').some((event) => event.structureId === 'CORE_01')) {
        firstCoreHitAfterDefenders = Math.min(firstCoreHitAfterDefenders, snapshot.tick - allDefendersDeadTick);
      }
    }

    const snapshot = runtime.getSnapshot();
    const coreHits = eventsOf(runtime, 'STRUCTURE_HIT').filter((event) => event.structureId === 'CORE_01');
    const contributors = new Set(coreHits.map((event) => event.squadId));
    const archerContributors = new Set(coreHits
      .filter((event) => event.squadId?.startsWith('blue-archer-'))
      .map((event) => event.squadId));
    const coreAssignments = eventsOf(runtime, 'STRUCTURE_STATION_ASSIGNED')
      .filter((event) => event.structureId === 'CORE_01');
    expect(allDefendersDeadTick).not.toBeNull();
    expect(firstCoreHitAfterDefenders).toBeLessThan(300);
    expect(maxArrivedMelee).toBeGreaterThanOrEqual(2);
    expect(maxArrivedRanged).toBeGreaterThanOrEqual(2);
    expect(contributors.size).toBeGreaterThanOrEqual(4);
    expect(archerContributors.size).toBe(2);
    expect(sawWaitingPosition).toBe(true);
    expect(snapshot.tasks.every((task) => task.stationCandidateCount > 0)).toBe(true);
    expect(snapshot.tasks.every((task) => task.structureHitCount
      === coreHits.filter((event) => event.squadId === task.squadId).length)).toBe(true);
    expect(coreAssignments.filter((event) => event.details?.formationLayer === 'RANGED_FRONT_FALLBACK'))
      .toHaveLength(0);
    expect(new Set(coreAssignments
      .filter((event) => event.details?.formationLayer === 'RANGED_REAR')
      .map((event) => event.squadId))).toEqual(new Set(['blue-archer-1', 'blue-archer-2']));
    expect(snapshot.tasks.filter((task) => task.stationFormationLayer === 'RANGED_FRONT_FALLBACK')).toHaveLength(0);
  }, 60_000);

  it('preserves two melee and two ranged core contributors during the real A-like normal progression', () => {
    const runtime = new BreakthroughRuntime({ map: NO328_BREAKTHROUGH_MAP });
    runtime.startEarly();
    const deployments: readonly [GameplayRole, Point, number][] = [
      ['shield', { x: 506.018, y: 202.05 }, 20],
      ['archer', { x: 535.631, y: 202.118 }, 24],
      ['archer', { x: 506.018, y: 202.05 }, 20],
      ['infantry', { x: 491.174, y: 227.829 }, 20],
      ['spearman', { x: 476.406, y: 201.982 }, 20],
      ['infantry', { x: 491.25, y: 176.202 }, 24],
    ];
    for (const [role, position, ticksAfter] of deployments) {
      if (runtime.getSnapshot().selectedRole !== role) {
        expect(runtime.selectDeploymentRole(role).accepted).toBe(true);
      }
      expect(runtime.deploySelectedAt('DEPLOY_MAIN', position)).toMatchObject({ accepted: true, reason: 'OK' });
      step(runtime, ticksAfter);
    }

    let maxArrivedMelee = 0;
    let maxArrivedRanged = 0;
    for (let index = 0; index < 3_001 && runtime.getSnapshot().phase !== 'RESULT'; index += 1) {
      runtime.step();
      const snapshot = runtime.getSnapshot();
      const arrived = snapshot.tasks.filter((task) => task.strategicTarget === 'CORE_01'
        && task.station
        && distanceBetween(task.actualPosition, task.station) <= 2.000001);
      maxArrivedMelee = Math.max(maxArrivedMelee,
        arrived.filter((task) => task.stationFormationLayer === 'MELEE_FRONT').length);
      maxArrivedRanged = Math.max(maxArrivedRanged,
        arrived.filter((task) => task.stationFormationLayer === 'RANGED_REAR').length);
    }

    const snapshot = runtime.getSnapshot();
    const coreHits = eventsOf(runtime, 'STRUCTURE_HIT').filter((event) => event.structureId === 'CORE_01');
    const contributors = new Set(coreHits.map((event) => event.squadId));
    const meleeContributors = new Set(coreHits
      .filter((event) => event.squadId && !event.squadId.startsWith('blue-archer-'))
      .map((event) => event.squadId));
    const rangedContributors = new Set(coreHits
      .filter((event) => event.squadId?.startsWith('blue-archer-'))
      .map((event) => event.squadId));
    expect(snapshot.result?.reason).toBe('CORE_DESTROYED');
    expect(eventsOf(runtime, 'RALLY_USED')).toHaveLength(0);
    expect(maxArrivedMelee).toBeGreaterThanOrEqual(2);
    expect(maxArrivedRanged).toBeGreaterThanOrEqual(2);
    expect(contributors.size).toBeGreaterThanOrEqual(4);
    expect(meleeContributors.size).toBeGreaterThanOrEqual(2);
    expect(rangedContributors).toEqual(new Set(['blue-archer-1', 'blue-archer-2']));
  }, 90_000);

  it('waits when frontage is full, then releases a dead owner and assigns the freed space', () => {
    const runtime = new BreakthroughRuntime({
      map: createRuntimeMap({
        mainRadius: 100,
        frontAnchor: { x: 550, y: 200 },
        coreAnchor: { x: 520, y: 200 },
        reserveAnchor: { x: 480, y: 200 },
        defenders: { x: 550, y: 200 },
        extraObstacles: [
          { id: 'corridor-north-wall', points: rectanglePoints(0, 0, 600, 180) },
          { id: 'corridor-south-wall', points: rectanglePoints(0, 220, 600, 400) },
        ],
      }),
    });
    runtime.startEarly();
    deploy(runtime, 'infantry', { x: 110, y: 200 });
    deploy(runtime, 'infantry', { x: 80, y: 200 });
    const ownerStationId = runtime.getSnapshot().tasks
      .find((task) => task.squadId === 'blue-infantry-1')?.stationId;
    expect(ownerStationId).not.toBeNull();
    const waiting = runtime.getSnapshot().tasks.find((task) => task.squadId === 'blue-infantry-2');
    expect(waiting).toMatchObject({
      stationId: null,
      station: null,
      failureReason: 'ATTACK_STATION_OCCUPIED',
    });
    expect(eventsOf(runtime, 'STRUCTURE_STATION_WAITING')
      .filter((event) => event.squadId === 'blue-infantry-2')).toHaveLength(1);

    for (let index = 0; index < 500 && playerSquadById(runtime, 'blue-infantry-1').alive; index += 1) {
      runtime.step();
    }
    expect(playerSquadById(runtime, 'blue-infantry-1').alive, JSON.stringify({
      squad: playerSquadById(runtime, 'blue-infantry-1'),
      tower: structure(runtime, 'TOWER_01'),
      launches: eventsOf(runtime, 'TOWER_PROJECTILE_LAUNCHED').map((event) => event.targetSquadId),
      hits: eventsOf(runtime, 'TOWER_PROJECTILE_HIT').map((event) => ({
        targetSquadId: event.targetSquadId, details: event.details,
      })),
      releases: eventsOf(runtime, 'STRUCTURE_STATION_RELEASED'),
    })).toBe(false);
    step(runtime, 2);
    const reassigned = runtime.getSnapshot().tasks.find((task) => task.squadId === 'blue-infantry-2');
    expect(reassigned?.stationId).toBe(ownerStationId);
    expect(reassigned?.failureReason).toBeNull();
    expect(eventsOf(runtime, 'STRUCTURE_STATION_RELEASED')).toContainEqual(
      expect.objectContaining({
        squadId: 'blue-infantry-1',
        details: expect.objectContaining({ reason: 'SQUAD_DIED' }),
      }),
    );
  });

  it('does not let one squad damage a direct enemy and a structure in the same tick', () => {
    const map = createRuntimeMap({
      mainCenter: { x: 222, y: 200 },
      frontAnchor: { x: 187, y: 200 },
      defenders: { x: 560, y: 340 },
    });
    const runtime = new BreakthroughRuntime({ map });
    startAndDeploy(runtime, 'infantry', { x: 222, y: 200 });
    step(runtime, 4);
    const squadHitTicks = new Set(eventsOf(runtime, 'SQUAD_HIT').map((event) => event.tick));
    const structureHitTicks = new Set(eventsOf(runtime, 'STRUCTURE_HIT').map((event) => event.tick));
    expect([...squadHitTicks].some((tick) => structureHitTicks.has(tick))).toBe(false);
    expect(squadHitTicks.size).toBeGreaterThan(0);
  });

  it('keeps pursuit time separate from in-range fighting and applies both exact limits', () => {
    expect(shouldEndLocalPursuit(39, 77.49)).toBe(false);
    expect(shouldEndLocalPursuit(40, 0)).toBe(true);
    expect(shouldEndLocalPursuit(0, 77.5)).toBe(true);
  });

  it('forces a player squad back to its strategic route before the same target can be reacquired', () => {
    const runtime = new BreakthroughRuntime({
      map: createRuntimeMap({
        mainCenter: { x: 100, y: 200 },
        mainRadius: 80,
        coreCenter: { x: 100, y: 200 },
        coreAnchor: { x: 470, y: 200 },
        reserveAnchor: { x: 190, y: 200 },
        frontAnchor: { x: 560, y: 40 },
        defenders: { x: 560, y: 40 },
      }),
    });
    startAndDeploy(runtime, 'shield', { x: 100, y: 200 });

    let returningTick = -1;
    let blockedTarget = '';
    for (let index = 0; index < 120; index += 1) {
      runtime.step();
      const task = runtime.getSnapshot().tasks[0];
      if (task?.engagementState === 'RETURNING_TO_TASK') {
        returningTick = runtime.getSnapshot().tick;
        blockedTarget = task.reacquireBlockedTargetSquadId ?? '';
        break;
      }
    }
    expect(returningTick).toBeGreaterThan(0);
    expect(blockedTarget).not.toBe('');
    const attacksAtReturn = eventsOf(runtime, 'ATTACK_STARTED').filter((event) =>
      event.squadId === 'blue-shield-1' && event.targetSquadId === blockedTarget).length;

    let recovered = false;
    for (let index = 0; index < 160; index += 1) {
      runtime.step();
      const task = runtime.getSnapshot().tasks[0];
      if (task?.engagementState === 'ADVANCING' && task.reacquireBlockedTargetSquadId === null) {
        recovered = true;
        break;
      }
      expect(eventsOf(runtime, 'ATTACK_STARTED').filter((event) =>
        event.squadId === 'blue-shield-1' && event.targetSquadId === blockedTarget)).toHaveLength(attacksAtReturn);
    }
    expect(recovered).toBe(true);
    expect(runtime.getSnapshot().tasks[0].returnAnchor).toBeNull();
  });

  it('forces a defender back to its assignment before the same player can be reacquired', () => {
    const runtime = new BreakthroughRuntime({
      map: createRuntimeMap({
        mainCenter: { x: 200, y: 150 },
        mainRadius: 50,
        towerStation: { x: 20, y: 150 },
        frontAnchor: { x: 320, y: 150 },
        defenders: { x: 560, y: 40 },
      }),
    });
    startAndDeploy(runtime, 'infantry', { x: 200, y: 150 });

    let blockedTarget = '';
    for (let index = 0; index < 100; index += 1) {
      runtime.step();
      const plan = runtime.getSnapshot().defenderTasks.find((task) => task.squadId === 'red-infantry-front');
      if (plan?.engagementState === 'RETURNING_TO_TASK') {
        blockedTarget = plan.reacquireBlockedTargetSquadId ?? '';
        break;
      }
    }
    expect(blockedTarget, JSON.stringify({
      defenderTasks: runtime.getSnapshot().defenderTasks,
      squads: runtime.getSnapshot().squads,
      attacks: eventsOf(runtime, 'ATTACK_STARTED'),
    })).toBe('blue-infantry-1');
    const attacksAtReturn = eventsOf(runtime, 'ATTACK_STARTED').filter((event) =>
      event.squadId === 'red-infantry-front' && event.targetSquadId === blockedTarget).length;

    let recovered = false;
    for (let index = 0; index < 180; index += 1) {
      runtime.step();
      const plan = runtime.getSnapshot().defenderTasks.find((task) => task.squadId === 'red-infantry-front');
      if (plan?.engagementState === 'ADVANCING' && plan.reacquireBlockedTargetSquadId === null) {
        recovered = true;
        break;
      }
      expect(eventsOf(runtime, 'ATTACK_STARTED').filter((event) =>
        event.squadId === 'red-infantry-front' && event.targetSquadId === blockedTarget)).toHaveLength(attacksAtReturn);
    }
    expect(recovered).toBe(true);
  });

  it('publishes a preparation timer without changing the 150-second combat timer contract', () => {
    const runtime = new BreakthroughRuntime({ map: createRuntimeMap() });
    expect(runtime.getPresentationSnapshot()).toMatchObject({
      phase: 'PREPARATION',
      preparationRemainingSeconds: 15,
      phaseTimer: { phase: 'PREPARATION', elapsedSeconds: 0, remainingSeconds: 15, totalSeconds: 15 },
      combatTimer: { elapsedSeconds: 0, remainingSeconds: 150 },
    });
    step(runtime, 20);
    expect(runtime.getPresentationSnapshot().phaseTimer).toEqual({
      phase: 'PREPARATION', elapsedSeconds: 1, remainingSeconds: 14, totalSeconds: 15,
    });
    expect(runtime.startEarly()).toBe(true);
    expect(runtime.getPresentationSnapshot()).toMatchObject({
      phase: 'COMBAT',
      preparationRemainingSeconds: 0,
      phaseTimer: { phase: 'COMBAT', elapsedSeconds: 0, remainingSeconds: 150, totalSeconds: 150 },
      combatTimer: { elapsedSeconds: 0, remainingSeconds: 150 },
    });
  });

  it('resumes the persistent structure task after a local target dies', () => {
    const runtime = new BreakthroughRuntime({
      map: createRuntimeMap({ frontAnchor: { x: 165, y: 200 }, mainRadius: 100 }),
    });
    runtime.startEarly();
    deployAll(runtime);
    for (let index = 0; index < 500; index += 1) {
      runtime.step();
      if (eventsOf(runtime, 'SQUAD_DIED').some((event) => event.squadId === 'red-infantry-front')) break;
    }
    expect(eventsOf(runtime, 'SQUAD_DIED').some((event) => event.squadId === 'red-infantry-front')).toBe(true);
    step(runtime, 3);
    const livingTasks = runtime.getSnapshot().tasks.filter((task) =>
      runtime.getSnapshot().squads.some((squad) => squad.squadId === task.squadId && squad.alive));
    expect(livingTasks.length).toBeGreaterThan(0);
    expect(livingTasks.every((task) => task.temporaryTargetSquadId === null)).toBe(true);
    expect(livingTasks.every((task) => task.strategicTarget === 'TOWER_01')).toBe(true);
  });

  it('cancels rally without cost and allows direct core override while the tower is alive', () => {
    const runtime = new BreakthroughRuntime({ map: createRuntimeMap() });
    startAndDeploy(runtime, 'shield', { x: 100, y: 200 });
    expect(runtime.beginRallySelection().accepted).toBe(true);
    expect(runtime.cancelInteraction().accepted).toBe(true);
    expect(runtime.getSnapshot().rallyRemaining).toBe(1);
    expect(runtime.beginRallySelection().accepted).toBe(true);
    const rally = runtime.chooseRallyTarget('CORE_01');
    expect(rally).toMatchObject({ accepted: true, reason: 'OK', acceptedSquadCount: 1 });
    expect(runtime.getSnapshot().rallyRemaining).toBe(0);
    expect(structure(runtime, 'TOWER_01').status).toBe('ACTIVE');
    expect(runtime.getSnapshot().tasks[0].strategicTarget).toBe('CORE_01');
  });

  it('does not consume rally when every living squad lacks a route to the selected structure', () => {
    const runtime = new BreakthroughRuntime({
      map: createRuntimeMap({ coreStation: { x: -100, y: 200 } }),
    });
    startAndDeploy(runtime, 'shield', { x: 100, y: 200 });
    const before = runtime.getSnapshot();
    const beforeTask = before.tasks[0];
    const beforeSquad = playerSquad(runtime);
    expect(runtime.beginRallySelection().accepted).toBe(true);
    expect(runtime.chooseRallyTarget('CORE_01')).toMatchObject({
      accepted: false,
      reason: 'NO_SQUAD_ACCEPTED',
      acceptedSquadCount: 0,
    });
    expect(runtime.getSnapshot().rallyRemaining).toBe(1);
    expect(runtime.getPresentationSnapshot().rally.mode).toBe('SELECTING_TARGET');
    const after = runtime.getSnapshot();
    expect(after.tasks[0]).toEqual(beforeTask);
    expect(playerSquad(runtime)).toEqual(beforeSquad);
  });

  it('changes only reachable squad tasks when a rally target is partially reachable', () => {
    const runtime = new BreakthroughRuntime({
      map: createRuntimeMap({
        coreStation: { x: 382, y: 12 },
        coreCenter: { x: 420, y: 12 },
        coreFootprint: rectanglePoints(410, 2, 430, 22),
      }),
    });
    runtime.startEarly();
    deploy(runtime, 'shield', { x: 100, y: 200 });
    deploy(runtime, 'archer', { x: 130, y: 200 });
    const shieldBefore = runtime.getSnapshot().tasks
      .find((task) => task.squadId === 'blue-shield-1');
    expect(shieldBefore?.stationId).not.toBeNull();

    expect(runtime.beginRallySelection().accepted).toBe(true);
    expect(runtime.chooseRallyTarget('CORE_01')).toMatchObject({
      accepted: true,
      acceptedSquadCount: 1,
    });

    const tasks = runtime.getSnapshot().tasks;
    expect(tasks.find((task) => task.squadId === 'blue-shield-1')).toEqual(shieldBefore);
    expect(tasks.find((task) => task.squadId === 'blue-archer-1')?.strategicTarget).toBe('CORE_01');
  });

  it('holds an ordinary reserve assignment for two seconds but lets core pressure interrupt it', () => {
    const frontAnchor = { x: 395, y: 330 };
    const coreAnchor = { x: 550, y: 120 };
    const runtime = new BreakthroughRuntime({
      map: createRuntimeMap({
        mainCenter: { x: 226, y: 200 },
        mainRadius: 50,
        towerStation: { x: 226, y: 200 },
        coreStation: { x: 226, y: 200 },
        coreCenter: { x: 405, y: 200 },
        coreFootprint: rectanglePoints(244, 190, 425, 210),
        frontAnchor,
        coreAnchor,
      }),
    });
    startAndDeploy(runtime, 'shield', { x: 226, y: 200 });
    step(runtime, 39);
    expect(reserveResponseEvents(runtime)).toHaveLength(0);
    runtime.step();
    const ordinary = reserveResponseEvents(runtime).filter((event) =>
      event.tick === 40 && JSON.stringify(event.details?.target) === JSON.stringify(frontAnchor));
    expect(ordinary, JSON.stringify({
      squad: playerSquad(runtime),
      structureHits: eventsOf(runtime, 'STRUCTURE_HIT'),
      reserveResponses: reserveResponseEvents(runtime),
      defenderTasks: runtime.getSnapshot().defenderTasks,
    })).toHaveLength(1);
    expect(ordinary[0].details?.target).toEqual(frontAnchor);

    expect(runtime.beginRallySelection().accepted).toBe(true);
    expect(runtime.chooseRallyTarget('CORE_01').accepted).toBe(true);
    runtime.step();
    const emergency = reserveResponseEvents(runtime).filter((event) => event.tick === 41);
    expect(emergency, JSON.stringify({
      squad: playerSquad(runtime),
      task: runtime.getSnapshot().tasks[0],
      structureHits: eventsOf(runtime, 'STRUCTURE_HIT'),
      reserveResponses: reserveResponseEvents(runtime),
      defenderTasks: runtime.getSnapshot().defenderTasks,
    })).toHaveLength(2);
    expect(emergency.every((event) => JSON.stringify(event.details?.target) === JSON.stringify(coreAnchor))).toBe(true);
  });

  it('rejects illegal deployment without consuming roster and rejects duplicate command ids deterministically', () => {
    const runtime = new BreakthroughRuntime({ map: createRuntimeMap() });
    runtime.startEarly();
    runtime.selectDeploymentRole('infantry');
    const illegal = runtime.deploySelectedAt('DEPLOY_MAIN', { x: 590, y: 390 }, 'same-command');
    expect(illegal).toMatchObject({ accepted: false, reason: 'OUTSIDE_DEPLOYMENT_ZONE' });
    expect(runtime.getSnapshot().reserveRoster).toHaveLength(6);
    const duplicate = runtime.deploySelectedAt('DEPLOY_MAIN', { x: 100, y: 200 }, 'same-command');
    expect(duplicate).toMatchObject({ accepted: false, reason: 'DUPLICATE_COMMAND' });
    expect(runtime.getSnapshot().reserveRoster).toHaveLength(6);
  });

  it('publishes the selected role legal centre radius instead of the raw deployment-zone edge', () => {
    const runtime = new BreakthroughRuntime({ map: createRuntimeMap({ mainRadius: 80 }) });
    runtime.startEarly();

    expect(runtime.selectDeploymentRole('shield').accepted).toBe(true);
    const shieldZone = runtime.getPresentationSnapshot().activeDeploymentZones
      .find((zone) => zone.id === 'DEPLOY_MAIN');
    expect(shieldZone?.radius).toBe(80);
    expect(shieldZone?.legalPlacementRadius).toBe(80 - G1_ROLE_DEFINITIONS.shield.radius);

    expect(runtime.selectDeploymentRole('archer').accepted).toBe(true);
    const archerZone = runtime.getPresentationSnapshot().activeDeploymentZones
      .find((zone) => zone.id === 'DEPLOY_MAIN');
    expect(archerZone?.legalPlacementRadius).toBe(80 - G1_ROLE_DEFINITIONS.archer.radius);
  });

  it('gives core destruction priority over simultaneous exhaustion and timeout', () => {
    expect(resolveBreakthroughResultReason({
      coreDestroyed: true,
      livingPlayerSquads: 0,
      reserveSquads: 0,
      timeExpired: true,
    })).toBe('CORE_DESTROYED');
    expect(resolveBreakthroughResultReason({
      coreDestroyed: false,
      livingPlayerSquads: 0,
      reserveSquads: 0,
      timeExpired: true,
    })).toBe('FORCE_EXHAUSTED');
  });

  it('resolves real same-tick core destruction ahead of timeout and cancels the in-flight attack', () => {
    const runtime = new BreakthroughRuntime({
      map: createRuntimeMap({
        mainCenter: { x: 222, y: 200 },
        towerStation: { x: 222, y: 200 },
        coreStation: { x: 222, y: 200 },
      }),
      config: testConfig({ combatSeconds: 0.05, coreMaxHp: 1 }),
    });
    startAndDeploy(runtime, 'infantry', { x: 222, y: 200 });
    expect(runtime.beginRallySelection().accepted).toBe(true);
    expect(runtime.chooseRallyTarget('CORE_01').accepted).toBe(true);
    runtime.step();
    expect(runtime.getSnapshot().phase).toBe('RESULT');
    expect(runtime.getSnapshot().result?.reason).toBe('CORE_DESTROYED');
    expect(eventsOf(runtime, 'TOWER_PROJECTILE_LAUNCHED')).toHaveLength(1);
    expect(eventsOf(runtime, 'TOWER_PROJECTILE_CANCELLED')).toEqual([
      expect.objectContaining({ details: expect.objectContaining({ reason: 'MATCH_ENDED' }) }),
    ]);
    expect(runtime.getSnapshot().pendingProjectiles).toHaveLength(0);
  });

  it('cleans match, tasks, projectile ledger, cursor, selection, rally and old result on restart', () => {
    const runtime = new BreakthroughRuntime({ map: createRuntimeMap() });
    startAndDeploy(runtime, 'infantry', { x: 100, y: 200 });
    runtime.step();
    expect(runtime.getSnapshot().pendingProjectiles).toHaveLength(1);
    runtime.beginRallySelection();
    runtime.chooseRallyTarget('CORE_01');
    const oldMatchId = runtime.getSnapshot().matchId;
    const restarted = runtime.restart();
    const snapshot = runtime.getSnapshot();
    expect(restarted.matchId).not.toBe(oldMatchId);
    expect(snapshot).toMatchObject({
      tick: 0,
      phase: 'PREPARATION',
      selectedRole: null,
      rallyRemaining: 1,
      result: null,
    });
    expect(snapshot.tasks).toHaveLength(0);
    expect(snapshot.pendingProjectiles).toHaveLength(0);
    expect(snapshot.reserveRoster).toHaveLength(6);
    expect(snapshot.squads.filter((squad) => squad.faction === 'BLUE')).toHaveLength(0);
    const events = runtime.getEvents(0);
    expect(events.latestSequence).toBe(1);
    expect(events.events.map((event) => event.kind)).toEqual(['PHASE_CHANGED']);
  });

  it('keeps the legacy deployment mode and its default layout unchanged', () => {
    const legacy = new DeploymentBattleSession();
    expect(legacy.getSnapshot().runtime.layoutId).toBe(LEGACY_FRONTIER_VILLAGE_LAYOUT_ID);
    expect(legacy.getSnapshot().phase).toBe('PREPARATION');
    expect(legacy.startEarly()).toBe(true);
    expect(legacy.getSnapshot().phase).toBe('COMBAT');
  });
});

function runtimeWithMainCenter(mainCenter: Point): BreakthroughRuntime {
  return new BreakthroughRuntime({ map: createRuntimeMap({ mainCenter, mainRadius: 20 }) });
}

function createRuntimeMap(options: Readonly<{
  mainCenter?: Point;
  mainRadius?: number;
  towerStation?: Point;
  towerStations?: readonly Point[];
  coreStation?: Point;
  coreStations?: readonly Point[];
  frontAnchor?: Point;
  coreAnchor?: Point;
  reserveAnchor?: Point;
  coreCenter?: Point;
  coreFootprint?: readonly Point[];
  defenders?: Point;
  extraObstacles?: readonly GroundObstacle[];
}> = {}): BreakthroughRuntimeMap {
  const rectangle = (left: number, top: number, right: number, bottom: number): Point[] => [
    { x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom },
  ];
  const mainCenter = options.mainCenter ?? { x: 100, y: 200 };
  const far = options.defenders ?? { x: 550, y: 80 };
  const coreStation = options.coreStation ?? { x: 392, y: 200 };
  const coreCenter = options.coreCenter ?? (options.coreStation
    ? { x: coreStation.x + 28, y: coreStation.y }
    : { x: 420, y: 200 });
  const coreFootprintCenter = options.coreStation ? coreCenter : { x: 420, y: 200 };
  const coreFootprint = options.coreFootprint?.map((point) => ({ ...point })) ?? rectangle(
    coreFootprintCenter.x - 10, coreFootprintCenter.y - 10,
    coreFootprintCenter.x + 10, coreFootprintCenter.y + 10,
  );
  const binding: BreakthroughMapBindingDefinition = {
    schemaVersion: 1,
    modeId: 'NO328_BREAKTHROUGH_PROTOTYPE_V0',
    mapId: 'MAP01_FRONTIER_VILLAGE',
    layoutId: 'NO328_BREAKTHROUGH_PROTOTYPE_V0',
    mapLayoutVersion: 'TEST',
    contentHash: `sha256:${'0'.repeat(64)}`,
    navigationSource: {
      layoutId: 'NO328_RUSH_RIVER_V1',
      contentHash: `sha256:${'1'.repeat(64)}`,
      obstaclePolicy: 'INHERIT_NAVIGATION_PLUS_ADDITIONS',
    },
    sceneBinding: { scenePath: 'TEST', environmentRootPath: 'TEST' },
    world: { width: 600, height: 400 },
    coordinateMapping: {
      gameplayOrigin: { x: 0, y: 0 },
      worldOrigin: { x: 0, y: 0, z: 0 },
      gameXWorldAxis: { x: 1, y: 0, z: 0 },
      gameYWorldAxis: { x: 0, y: 0, z: -1 },
      worldUnitsPerGameplayUnit: 0.1,
      north: 'NEGATIVE_GAME_Y',
    },
    cameraBounds: {
      minX: 0, maxX: 600, minY: 0, maxY: 400,
      defaultFocus: { x: 300, y: 200 }, overviewFocus: { x: 300, y: 200 },
    },
    deploymentZones: {
      DEPLOY_MAIN: { id: 'DEPLOY_MAIN', center: mainCenter, radius: options.mainRadius ?? 90, sceneObjectPath: 'MAIN' },
      DEPLOY_FLANK: { id: 'DEPLOY_FLANK', center: { x: 100, y: 300 }, radius: 80, sceneObjectPath: 'FLANK' },
    },
    structures: {
      TOWER_01: {
        id: 'TOWER_01', center: { x: 250, y: 200 }, footprint: rectangle(240, 190, 260, 210),
        attackStations: options.towerStations?.map((point) => ({ ...point }))
          ?? [options.towerStation ?? { x: 222, y: 200 }], sceneObjectPath: 'TOWER',
      },
      CORE_01: {
        id: 'CORE_01', center: coreCenter,
        footprint: coreFootprint,
        attackStations: options.coreStations?.map((point) => ({ ...point })) ?? [coreStation], sceneObjectPath: 'CORE',
      },
    },
    defenderAnchors: {
      GARRISON_FRONT: options.frontAnchor ?? far,
      GARRISON_CORE: options.coreAnchor ?? { x: far.x, y: far.y + 40 },
      RESERVE_ANCHOR: options.reserveAnchor ?? { x: far.x, y: Math.min(370, far.y + 160) },
    },
    approaches: {
      MAIN_APPROACH: [mainCenter, { x: 222, y: 200 }],
      FLANK_APPROACH: [{ x: 100, y: 300 }, { x: 160, y: 260 }, { x: 222, y: 200 }],
    },
    additionalNavigationObstacles: [],
    lineOfSightBlockerIds: ['tower-cannon-l3-center-north', 'test-core'],
  };
  return {
    binding,
    navigation: {
      bounds: { width: 600, height: 400 },
      playableArea: rectangle(0, 0, 600, 400),
      gridSize: 10,
      obstacles: [
        { id: 'tower-cannon-l3-center-north', points: rectangle(240, 190, 260, 210) },
        { id: 'test-core', points: coreFootprint.map((point) => ({ ...point })) },
        ...(options.extraObstacles ?? []).map((obstacle) => ({
          id: obstacle.id,
          points: obstacle.points.map((point) => ({ ...point })),
        })),
      ],
    },
  };
}

function rectanglePoints(left: number, top: number, right: number, bottom: number): Point[] {
  return [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
}

function testConfig(options: Readonly<{
  towerMaxHp?: number;
  coreMaxHp?: number;
  combatSeconds?: number;
  projectileFlightTicks?: number;
}> = {}): BreakthroughB0Config {
  return {
    ...NO328_BREAKTHROUGH_B0,
    combatSeconds: options.combatSeconds ?? NO328_BREAKTHROUGH_B0.combatSeconds,
    tower: {
      ...NO328_BREAKTHROUGH_B0.tower,
      maxHp: options.towerMaxHp ?? NO328_BREAKTHROUGH_B0.tower.maxHp,
      projectileFlightTicks: options.projectileFlightTicks ?? NO328_BREAKTHROUGH_B0.tower.projectileFlightTicks,
    },
    core: {
      ...NO328_BREAKTHROUGH_B0.core,
      maxHp: options.coreMaxHp ?? NO328_BREAKTHROUGH_B0.core.maxHp,
    },
  } as unknown as BreakthroughB0Config;
}

function startAndDeploy(runtime: BreakthroughRuntime, role: GameplayRole, position: Point): void {
  runtime.startEarly();
  deploy(runtime, role, position);
}

function deploy(runtime: BreakthroughRuntime, role: GameplayRole, position: Point): void {
  if (runtime.getSnapshot().selectedRole !== role) {
    expect(runtime.selectDeploymentRole(role).accepted).toBe(true);
  }
  expect(runtime.deploySelectedAt('DEPLOY_MAIN', position).accepted).toBe(true);
}

function deployAll(runtime: BreakthroughRuntime): void {
  const entries: readonly [GameplayRole, Point][] = [
    ['infantry', { x: 80, y: 175 }],
    ['infantry', { x: 80, y: 225 }],
    ['spearman', { x: 105, y: 150 }],
    ['archer', { x: 105, y: 250 }],
    ['archer', { x: 130, y: 175 }],
    ['shield', { x: 130, y: 225 }],
  ];
  for (const [role, position] of entries) deploy(runtime, role, position);
}

function playerSquad(runtime: BreakthroughRuntime) {
  const squad = runtime.getSnapshot().squads.find((candidate) => candidate.faction === 'BLUE');
  if (!squad) throw new Error('Expected player squad.');
  return squad;
}

function playerSquadById(runtime: BreakthroughRuntime, squadId: string) {
  const squad = runtime.getSnapshot().squads.find((candidate) => candidate.squadId === squadId);
  if (!squad) throw new Error(`Expected player squad ${squadId}.`);
  return squad;
}

function assertDistinctRoleFrontage(
  runtime: BreakthroughRuntime,
  structureId: 'TOWER_01' | 'CORE_01',
  expectedAssigned = 6,
): void {
  const snapshot = runtime.getSnapshot();
  const map = runtime.getMapBinding();
  const structure = map.structures[structureId];
  const tasks = snapshot.tasks.filter((task) => task.strategicTarget === structureId)
    .sort((left, right) => left.squadId.localeCompare(right.squadId));
  expect(tasks).toHaveLength(6);
  const assignedTasks = tasks.filter((task) => task.stationId !== null && task.station !== null);
  expect(assignedTasks, JSON.stringify({
    tasks,
    stationEvents: eventsOf(runtime, 'STRUCTURE_STATION_ASSIGNED'),
    waitingEvents: eventsOf(runtime, 'STRUCTURE_STATION_WAITING'),
  })).toHaveLength(expectedAssigned);
  expect(new Set(assignedTasks.map((task) => task.stationId)).size).toBe(expectedAssigned);
  expect(new Set(assignedTasks.map((task) =>
    `${task.station!.x.toFixed(4)},${task.station!.y.toFixed(4)}`)).size).toBe(expectedAssigned);

  const squadById = new Map(snapshot.squads.map((squad) => [squad.squadId, squad] as const));
  const boundaryDistances = assignedTasks.map((task) => {
    const squad = squadById.get(task.squadId)!;
    const distance = distanceToPolygon(task.station!, structure.footprint);
    expect(distance).toBeLessThanOrEqual(G1_ROLE_DEFINITIONS[squad.role].attackRange + 1e-6);
    return { role: squad.role, distance };
  });
  for (let left = 0; left < assignedTasks.length; left += 1) {
    for (let right = left + 1; right < assignedTasks.length; right += 1) {
      const leftSquad = squadById.get(assignedTasks[left].squadId)!;
      const rightSquad = squadById.get(assignedTasks[right].squadId)!;
      expect(distanceBetween(assignedTasks[left].station!, assignedTasks[right].station!)).toBeGreaterThanOrEqual(
        G1_ROLE_DEFINITIONS[leftSquad.role].radius + G1_ROLE_DEFINITIONS[rightSquad.role].radius + 4 - 1e-6,
      );
    }
  }
  const archerDistances = boundaryDistances.filter((entry) => entry.role === 'archer').map((entry) => entry.distance);
  const meleeDistances = boundaryDistances.filter((entry) => entry.role !== 'archer').map((entry) => entry.distance);
  expect(Math.min(...archerDistances)).toBeGreaterThan(Math.max(...meleeDistances));
}

function distanceToPolygon(point: Point, polygon: readonly Readonly<Point>[]): number {
  return Math.min(...polygon.map((start, index) =>
    distanceToSegment(point, start, polygon[(index + 1) % polygon.length])));
}

function distanceToSegment(point: Point, start: Readonly<Point>, end: Readonly<Point>): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (dx === 0 && dy === 0) return distanceBetween(point, start);
  const ratio = Math.max(0, Math.min(1,
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy)));
  return distanceBetween(point, { x: start.x + ratio * dx, y: start.y + ratio * dy });
}

function distanceBetween(left: Readonly<Point>, right: Readonly<Point>): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function structure(runtime: BreakthroughRuntime, id: 'TOWER_01' | 'CORE_01') {
  const found = runtime.getSnapshot().structures.find((candidate) => candidate.structureId === id);
  if (!found) throw new Error(`Expected ${id}.`);
  return found;
}

function eventsOf(runtime: BreakthroughRuntime, kind: ReturnType<BreakthroughRuntime['getEvents']>['events'][number]['kind']) {
  return runtime.getEvents(0).events.filter((event) => event.kind === kind);
}

function reserveResponseEvents(runtime: BreakthroughRuntime) {
  return eventsOf(runtime, 'ORDER_CHANGED').filter((event) => event.details?.source === 'reserve-response');
}

function step(runtime: BreakthroughRuntime, count: number): void {
  for (let index = 0; index < count; index += 1) runtime.step();
}
