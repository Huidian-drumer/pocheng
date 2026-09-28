import { describe, expect, it } from 'vitest';
import { FRONTIER_VILLAGE_MAP } from '../src/game/g2/FrontierVillageMap';
import {
  G3_EAST_SOUTH_CONFIG,
} from '../src/game/g3/G3DefenseConfig';
import { DeploymentBattleSession } from '../src/game/g4/DeploymentBattleSession';
import { G45GameplayPresentationBridge } from '../src/presentation/g45/G45GameplayPresentationBridge';
import { G45PresentationMapper } from '../src/presentation/g45/G45PresentationMapper';

describe('G4.5 deployment battle session', () => {
  it('keeps the validated runtime/controller composition on one 50ms step', () => {
    const session = new DeploymentBattleSession({ aiEnabled: false });
    expect(session.getSnapshot().deploymentPool).toMatchObject({
      mode: 'DEFERRED_POOL', reserve: 6, alive: 0, dead: 0,
    });
    expect(() => session.step(0.04)).toThrow(/fixed 50ms step/);
    expect(session.startEarly()).toBe(true);
    const before = session.getSnapshot().runtime.tick;
    session.step();
    expect(session.getSnapshot().runtime.tick).toBe(before + 1);
  });

  it('preserves the interaction state and objective intent through the headless facade', () => {
    const session = new DeploymentBattleSession({ aiEnabled: false });
    session.startEarly();
    expect(session.selectDeploymentRole('shield')).toEqual({ accepted: true, reason: 'OK' });
    const point = FRONTIER_VILLAGE_MAP.rallies.NORTH_RALLY.deploymentZone.center;
    expect(session.deploySelectedAt('NORTH_RALLY', point)).toMatchObject({
      accepted: true,
      squadId: 'blue-shield-secondary',
      targetObjectiveId: 'BARRACKS',
    });
    expect(session.getInteractionState()).toMatchObject({
      reserveCount: 5,
      deployedAliveCount: 1,
      squadTasks: [{ squadId: 'blue-shield-secondary', objectiveId: 'BARRACKS' }],
    });
  });
});

describe('G4.5 gameplay presentation contract', () => {
  it('maps only own and currently visible enemy squads without hidden runtime state', () => {
    const session = new DeploymentBattleSession({ aiEnabled: false });
    const observation = session.getObservation();
    const mapped = new G45PresentationMapper().map({
      matchId: 'visibility-test',
      snapshotSequence: 1,
      gameplay: session.getSnapshot(),
      observation,
      interaction: session.getInteractionState(),
    });
    const observedSquadIds = new Set(observation.squads.map((squad) => squad.squadId));
    const mappedSquadIds = new Set(mapped.units.map((unit) => unit.squadId));
    expect(mappedSquadIds).toEqual(observedSquadIds);
    expect(mapped.visibleEnemyUnits.every((unit) => unit.faction === 'RED')).toBe(true);
    expect(mapped.units.every((unit) => observedSquadIds.has(unit.squadId))).toBe(true);
    expect(mapped).not.toHaveProperty('runtime');
    expect(mapped).not.toHaveProperty('control');
    expect(mapped.coordinateContract).toMatchObject({
      gameXMapsTo: 'WORLD_X',
      gameYMapsTo: 'NEGATIVE_WORLD_Z',
      facingUnit: 'DEGREES',
      facingZero: 'MAP_NORTH_WORLD_POSITIVE_Z',
      facingPositive: 'CLOCKWISE',
    });
  });

  it('publishes required schema, units, command-safe public state, and monotonic events', () => {
    const bridge = new G45GameplayPresentationBridge({ aiEnabled: false });
    expect(bridge.start()).toBe(true);
    expect(bridge.selectDeploymentRole('infantry')).toEqual({ accepted: true, reason: 'OK' });
    const deployed = bridge.deploySelectedAt(
      'NORTH_RALLY',
      FRONTIER_VILLAGE_MAP.rallies.NORTH_RALLY.deploymentZone.center,
    );
    expect(deployed.accepted).toBe(true);

    const snapshot = bridge.getSnapshot();
    expect(snapshot).toMatchObject({
      protocolVersion: 1,
      fixedStepSeconds: 0.05,
      mapId: 'MAP01_FRONTIER_VILLAGE',
      halfPhase: 'COMBAT',
      playerFaction: 'BLUE',
      aiFaction: 'RED',
      rallyConfiguration: {
        primaryRally: 'NORTH_RALLY', secondaryRally: 'WEST_RALLY',
      },
      deployment: { selectedRole: 'infantry' },
      rally: { remaining: 1 },
    });
    expect(snapshot.activeDeploymentZones.map((zone) => zone.rallyId)).toEqual([
      'NORTH_RALLY', 'WEST_RALLY',
    ]);
    expect(snapshot.remainingDeploymentRoster).toHaveLength(5);
    expect(snapshot.units).toHaveLength(6);
    expect(snapshot.units.every((unit) => unit.faction === 'BLUE'
      && unit.squadId === deployed.squadId
      && unit.visible
      && Number.isFinite(unit.facing))).toBe(true);
    expect(snapshot.commandPoints.faction).toBe('BLUE');
    expect(Object.isFrozen(snapshot)).toBe(true);

    const events = bridge.getEvents();
    expect(events.events.filter((event) => event.kind === 'UNIT_SPAWNED')).toHaveLength(6);
    expect(events.events.map((event) => event.kind)).toContain('PLAYER_DEPLOYMENT_SELECTED');
    expect(events.events.map((event) => event.kind)).toContain('PLAYER_DEPLOYED');
    expect(events.events.map((event) => event.sequence)).toEqual(
      [...events.events.map((event) => event.sequence)].sort((left, right) => left - right),
    );
    const lastSequence = events.latestSequence;
    expect(bridge.getEvents(lastSequence).events).toEqual([]);
  });

  it('derives Rally feedback at the authoritative acceptance step', () => {
    const bridge = new G45GameplayPresentationBridge({ aiEnabled: false });
    bridge.start();
    bridge.selectDeploymentRole('shield');
    expect(bridge.deploySelectedAt(
      'NORTH_RALLY',
      FRONTIER_VILLAGE_MAP.rallies.NORTH_RALLY.deploymentZone.center,
    ).accepted).toBe(true);
    bridge.step();
    expect(bridge.beginRallySelection()).toEqual({ accepted: true, reason: 'OK' });
    expect(bridge.chooseRallyTarget('WORKSHOP')).toMatchObject({
      pendingSquadCount: 1,
    });
    bridge.step();
    expect(bridge.getSnapshot().rally).toMatchObject({ remaining: 0 });
    const kinds = bridge.getEvents().events.map((event) => event.kind);
    expect(kinds).toContain('RALLY_USED');
    expect(kinds).toContain('RALLY_COMMAND_USED');
    expect(bridge.getEvents().events.find((event) => event.kind === 'RALLY_USED'))
      .toMatchObject({ objectiveId: 'WORKSHOP' });
  });

  it('restarts cleanly and accepts a new adjacent direction configuration', () => {
    const bridge = new G45GameplayPresentationBridge({ aiEnabled: false });
    const firstMatch = bridge.getSnapshot().matchId;
    bridge.start();
    bridge.selectDeploymentRole('archer');
    bridge.deploySelectedAt(
      'NORTH_RALLY',
      FRONTIER_VILLAGE_MAP.rallies.NORTH_RALLY.deploymentZone.center,
    );
    const restarted = bridge.restart(G3_EAST_SOUTH_CONFIG);
    expect(restarted.matchId).not.toBe(firstMatch);
    expect(restarted).toMatchObject({
      halfPhase: 'PREPARATION',
      rallyConfiguration: { primaryRally: 'EAST_RALLY', secondaryRally: 'SOUTH_RALLY' },
    });
    expect(restarted.activeDeploymentZones.map((zone) => zone.rallyId)).toEqual([
      'EAST_RALLY', 'SOUTH_RALLY',
    ]);
    expect(restarted.remainingDeploymentRoster).toHaveLength(6);
    expect(bridge.getEvents().events).toEqual([]);
  });
});
