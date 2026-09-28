import { describe, expect, it } from 'vitest';
import type { Point } from '../src/game/g1/types';
import { FRONTIER_VILLAGE_MAP, pointDistance } from '../src/game/g2/FrontierVillageMap';
import { G3_DEFAULT_NORTH_WEST_CONFIG } from '../src/game/g3/G3DefenseConfig';
import { G3_ATTACKER_ROSTER } from '../src/game/g3/G3DefenseFixture';
import { G4HalfRuntime } from '../src/game/g4/G4HalfRuntime';

describe('deployment-battle opt-in runtime authority', () => {
  it('keeps the established RTS runtime as the unchanged default', () => {
    const runtime = new G4HalfRuntime({
      config: G3_DEFAULT_NORTH_WEST_CONFIG,
      timingProfile: 'PLAYABILITY_TIMING_CANDIDATE_A',
      aiEnabled: false,
    });

    expect(runtime.getSnapshot().runtime.control.squads.filter((squad) => squad.faction === 'BLUE'))
      .toHaveLength(6);
    expect(runtime.getDeploymentPoolSnapshot()).toMatchObject({
      mode: 'RTS_PREASSIGNED', total: 6, reserve: 0, alive: 6, dead: 0,
    });
    expect(runtime.deployCombatSquad(
      'old-rts-cannot-deploy-during-combat',
      G3_ATTACKER_ROSTER[0]!.squadId,
      'NORTH_RALLY',
      FRONTIER_VILLAGE_MAP.rallies.NORTH_RALLY.deploymentZone.center,
    )).toMatchObject({ accepted: false, reasonCode: 'MODE_NOT_ALLOWED' });

    expect(runtime.startEarly()).toBe(true);
    expect(runtime.getSnapshot().runtime.control.squads.filter((squad) => squad.faction === 'BLUE'))
      .toHaveLength(6);
  });

  it('starts the opt-in battle with all six squads in reserve and zero BLUE entities', () => {
    const runtime = deferredRuntime();
    expect(runtime.getSnapshot().runtime.control.squads.filter((squad) => squad.faction === 'BLUE'))
      .toHaveLength(0);
    expect(runtime.getDeploymentPoolSnapshot()).toMatchObject({
      mode: 'DEFERRED_POOL', total: 6, reserve: 6, alive: 0, dead: 0,
    });
    expect(runtime.deploySquad(G3_ATTACKER_ROSTER[0]!.squadId, 'NORTH_RALLY'))
      .toMatchObject({ accepted: false, reasonCode: 'MODE_NOT_ALLOWED' });

    expect(runtime.startEarly()).toBe(true);
    expect(runtime.getSnapshot().phase).toBe('COMBAT');
    expect(runtime.getSnapshot().runtime.control.squads.filter((squad) => squad.faction === 'BLUE'))
      .toHaveLength(0);
    expect(runtime.getPlayerObservation().squads.filter((squad) => squad.faction === 'BLUE'))
      .toHaveLength(0);
  });

  it('accepts one legal squad deployment without spending command points', () => {
    const runtime = startedDeferredRuntime();
    const before = runtime.getSnapshot().runtime.control.commandPoints.BLUE.current;
    const roster = G3_ATTACKER_ROSTER[0]!;
    const point = { x: 500, y: 56 };
    const result = runtime.deployCombatSquad('deploy-legal-1', roster.squadId, 'NORTH_RALLY', point);

    expect(result).toEqual(expect.objectContaining({
      accepted: true,
      reasonCode: 'OK',
      commandId: 'deploy-legal-1',
      squadId: roster.squadId,
      rallyId: 'NORTH_RALLY',
      position: point,
    }));
    const snapshot = runtime.getSnapshot();
    expect(snapshot.runtime.control.commandPoints.BLUE.current).toBe(before);
    expect(snapshot.runtime.control.squads.find((squad) => squad.squadId === roster.squadId))
      .toMatchObject({ faction: 'BLUE', role: roster.role, alive: true, position: point });
    expect(snapshot.deploymentPool).toMatchObject({ total: 6, reserve: 5, alive: 1, dead: 0 });
    expect(snapshot.deploymentPool.reserve + snapshot.deploymentPool.alive + snapshot.deploymentPool.dead)
      .toBe(6);
  });

  it('rejects wrong phase, invalid ids, unknown squads, inactive zones, and illegal positions', () => {
    const runtime = deferredRuntime();
    const roster = G3_ATTACKER_ROSTER[0]!;
    expect(runtime.deployCombatSquad('before-combat', roster.squadId, 'NORTH_RALLY', { x: 500, y: 85 }))
      .toMatchObject({ accepted: false, reasonCode: 'NOT_COMBAT' });
    expect(runtime.deployCombatSquad('', roster.squadId, 'NORTH_RALLY', { x: 500, y: 85 }))
      .toMatchObject({ accepted: false, reasonCode: 'INVALID_COMMAND_ID' });
    runtime.startEarly();

    expect(runtime.deployCombatSquad('unknown', 'blue-not-in-frozen-roster', 'NORTH_RALLY', { x: 500, y: 85 }))
      .toMatchObject({ accepted: false, reasonCode: 'UNKNOWN_SQUAD' });
    expect(runtime.deployCombatSquad('inactive', roster.squadId, 'EAST_RALLY', { x: 1270, y: 420 }))
      .toMatchObject({ accepted: false, reasonCode: 'INACTIVE_RALLY' });
    expect(runtime.deployCombatSquad('outside', roster.squadId, 'NORTH_RALLY', { x: 700, y: 500 }))
      .toMatchObject({ accepted: false, reasonCode: 'OUTSIDE_DEPLOYMENT_ZONE' });
    expect(runtime.deployCombatSquad('not-finite', roster.squadId, 'NORTH_RALLY', { x: Number.NaN, y: 85 }))
      .toMatchObject({ accepted: false, reasonCode: 'INVALID_POSITION' });
    expect(runtime.getDeploymentPoolSnapshot()).toMatchObject({ reserve: 6, alive: 0, dead: 0 });
  });

  it('makes command ids and the fixed squad identities idempotent', () => {
    const runtime = startedDeferredRuntime();
    const first = G3_ATTACKER_ROSTER[0]!;
    const second = G3_ATTACKER_ROSTER[1]!;
    expect(runtime.deployCombatSquad('same-command', first.squadId, 'NORTH_RALLY', { x: 470, y: 85 }).accepted)
      .toBe(true);
    expect(runtime.deployCombatSquad('same-command', second.squadId, 'NORTH_RALLY', { x: 530, y: 85 }))
      .toMatchObject({ accepted: false, reasonCode: 'DUPLICATE_COMMAND' });
    expect(runtime.deployCombatSquad('same-squad-new-command', first.squadId, 'WEST_RALLY', { x: 250, y: 600 }))
      .toMatchObject({ accepted: false, reasonCode: 'SQUAD_UNAVAILABLE' });
    expect(runtime.getDeploymentPoolSnapshot()).toMatchObject({ reserve: 5, alive: 1, dead: 0 });
  });

  it('rejects an occupied spawn without consuming another reserve squad', () => {
    const runtime = startedDeferredRuntime();
    const point = { x: 500, y: 85 };
    expect(runtime.deployCombatSquad('occupy', G3_ATTACKER_ROSTER[0]!.squadId, 'NORTH_RALLY', point).accepted)
      .toBe(true);
    expect(runtime.deployCombatSquad('blocked', G3_ATTACKER_ROSTER[1]!.squadId, 'NORTH_RALLY', point))
      .toMatchObject({ accepted: false, reasonCode: 'POSITION_BLOCKED' });
    expect(runtime.getDeploymentPoolSnapshot()).toMatchObject({ reserve: 5, alive: 1, dead: 0 });
  });

  it('allows all six frozen squads to enter through one active zone with real spacing', () => {
    const runtime = startedDeferredRuntime();
    const center = FRONTIER_VILLAGE_MAP.rallies.NORTH_RALLY.deploymentZone.center;
    const points = hexagon(center, 36);

    G3_ATTACKER_ROSTER.forEach((roster, index) => {
      expect(runtime.deployCombatSquad(
        `same-zone-${index + 1}`,
        roster.squadId,
        'NORTH_RALLY',
        points[index]!,
      )).toMatchObject({ accepted: true, reasonCode: 'OK' });
    });

    const snapshot = runtime.getSnapshot();
    expect(snapshot.deploymentPool).toMatchObject({ total: 6, reserve: 0, alive: 6, dead: 0 });
    const blue = snapshot.runtime.control.squads.filter((squad) => squad.faction === 'BLUE');
    expect(blue).toHaveLength(6);
    expect(new Set(blue.map((squad) => `${squad.position.x.toFixed(3)},${squad.position.y.toFixed(3)}`)).size)
      .toBe(6);
    for (const squad of blue) {
      expect(pointDistance(squad.position, center))
        .toBeLessThanOrEqual(FRONTIER_VILLAGE_MAP.rallies.NORTH_RALLY.deploymentZone.radius);
    }
  });
});

function deferredRuntime(): G4HalfRuntime {
  return new G4HalfRuntime({
    config: G3_DEFAULT_NORTH_WEST_CONFIG,
    timingProfile: 'PLAYABILITY_TIMING_CANDIDATE_A',
    aiEnabled: false,
    deploymentMode: 'DEFERRED_POOL',
  });
}

function startedDeferredRuntime(): G4HalfRuntime {
  const runtime = deferredRuntime();
  runtime.startEarly();
  return runtime;
}

function hexagon(center: Readonly<Point>, radius: number): Point[] {
  return Array.from({ length: 6 }, (_, index) => {
    const angle = -Math.PI / 2 + (Math.PI * 2 * index) / 6;
    return {
      x: center.x + Math.cos(angle) * radius,
      y: center.y + Math.sin(angle) * radius,
    };
  });
}
