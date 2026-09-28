import { describe, expect, it } from 'vitest';
import { ControlSimulation } from '../src/game/g1/ControlSimulation';
import { G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import type { GameplayRole, Point, SquadState, VillageControlState } from '../src/game/g1/types';
import { FRONTIER_VILLAGE_MAP, pointDistance } from '../src/game/g2/FrontierVillageMap';
import { ObjectiveCaptureSystem } from '../src/game/g2/ObjectiveCaptureSystem';
import { G3_DEFAULT_NORTH_WEST_CONFIG } from '../src/game/g3/G3DefenseConfig';
import { G3_ATTACKER_ROSTER } from '../src/game/g3/G3DefenseFixture';
import { G3DefenseRuntime } from '../src/game/g3/G3DefenseRuntime';
import {
  G42InteractionController,
  type G42RosterEntry,
} from '../src/game/g4/G42InteractionController';
import { G4_PLAYABILITY_TIMING_CANDIDATE_A } from '../src/game/g4/G4FirstPlayableConfig';
import { G4HalfRuntime } from '../src/game/g4/G4HalfRuntime';
import { G4PlaythroughDriver } from '../src/game/g4/G4PlaythroughDriver';

const G42_ROSTER: readonly G42RosterEntry[] = Object.freeze(G3_ATTACKER_ROSTER.map((entry) => Object.freeze({
  squadId: entry.squadId,
  role: entry.role,
  defaultGroup: entry.deployment,
})));

describe('G4.2 deployment and G1-G4 authority regression', () => {
  it('[G42-36-23] inactive Rally still cannot deploy', () => {
    const runtime = new G4HalfRuntime({
      config: G3_DEFAULT_NORTH_WEST_CONFIG,
      timingProfile: 'PLAYABILITY_TIMING_CANDIDATE_A',
      aiEnabled: false,
    });
    const result = runtime.deploySquad(G3_ATTACKER_ROSTER[0]!.squadId, 'EAST_RALLY');
    expect(result).toMatchObject({ accepted: false, reasonCode: 'INACTIVE_RALLY' });
    expect(runtime.getSnapshot().deployments[0]!.rallyId).toBeNull();
  });

  it('[G42-36-24] Primary and Secondary groups physically spawn at their correct active Rally', () => {
    const runtime = new G4HalfRuntime({
      config: G3_DEFAULT_NORTH_WEST_CONFIG,
      timingProfile: 'PLAYABILITY_TIMING_CANDIDATE_A',
      aiEnabled: false,
    });
    const controller = new G42InteractionController({
      commandPort: runtime.createPlayerCommandPort(),
      getControlSnapshot: () => runtime.getSnapshot().runtime.control,
      getObservation: () => runtime.getPlayerObservation(),
      navigationMap: FRONTIER_VILLAGE_MAP.groundNavigation,
      roster: G42_ROSTER,
    });
    expect(controller.moveSquadToGroup('blue-archer-primary', 'SECONDARY')).toBe(true);
    const groups = controller.getInteractionState().groups;
    for (const squadId of groups.PRIMARY) {
      expect(runtime.deploySquad(squadId, G3_DEFAULT_NORTH_WEST_CONFIG.primaryRally).accepted).toBe(true);
    }
    for (const squadId of groups.SECONDARY) {
      expect(runtime.deploySquad(squadId, G3_DEFAULT_NORTH_WEST_CONFIG.secondaryRally).accepted).toBe(true);
    }
    expect(runtime.startEarly()).toBe(true);

    const snapshot = runtime.getSnapshot();
    expect(snapshot.phase).toBe('COMBAT');
    expect(snapshot.deployments.filter((entry) => entry.rallyId === 'NORTH_RALLY')).toHaveLength(2);
    expect(snapshot.deployments.filter((entry) => entry.rallyId === 'WEST_RALLY')).toHaveLength(4);
    for (const deployment of snapshot.deployments) {
      const squad = snapshot.runtime.control.squads.find((candidate) => candidate.squadId === deployment.squadId)!;
      const rally = FRONTIER_VILLAGE_MAP.rallies[deployment.rallyId!];
      expect(pointDistance(squad.position, rally.deploymentZone.center)).toBeLessThanOrEqual(rally.deploymentZone.radius);
      expect(squad.rally).toEqual(rally.anchor);
    }
  });

  it('[G42-36-25] existing G1 GameplayCommand API remains unchanged', () => {
    const simulation = new ControlSimulation();
    const port = simulation.createCommandPort('local-player');
    expect(port.issue('g42-g1-regression', {
      kind: 'MOVE', squadId: 'blue-infantry-squad', target: { x: 275, y: 155 },
    })).toBeNull();
    simulation.step();
    expect(simulation.drainCommandResults()).toContainEqual(expect.objectContaining({
      commandId: 'g42-g1-regression', accepted: true, reasonCode: 'OK',
    }));
    expect(simulation.getSnapshot().squads.find((squad) => squad.squadId === 'blue-infantry-squad')?.order)
      .toBe('MOVING');
  });

  it('[G42-36-26] G2 Capture remains 8s/10s and multiple squads do not accelerate it', () => {
    expect(FRONTIER_VILLAGE_MAP.objectives.BARRACKS.captureSeconds).toBe(8);
    expect(FRONTIER_VILLAGE_MAP.objectives.COMMAND.captureSeconds).toBe(10);
    const one = new ObjectiveCaptureSystem(G3_DEFAULT_NORTH_WEST_CONFIG);
    const two = new ObjectiveCaptureSystem(G3_DEFAULT_NORTH_WEST_CONFIG);
    const point = FRONTIER_VILLAGE_MAP.objectives.BARRACKS.position;
    const oneSquad = controlAt(point, 1);
    const twoSquads = controlAt(point, 2);
    for (let tick = 0; tick < 80; tick += 1) {
      one.step(oneSquad, 0.05);
      two.step(twoSquads, 0.05);
    }
    expect(captureProgress(one, 'BARRACKS')).toBeCloseTo(0.5, 8);
    expect(captureProgress(two, 'BARRACKS')).toBeCloseTo(captureProgress(one, 'BARRACKS'), 8);
    for (let tick = 0; tick < 80; tick += 1) one.step(oneSquad, 0.05);
    expect(one.getStates().find((state) => state.id === 'BARRACKS')?.owner).toBe('BLUE');
  });

  it('[G42-36-27] G3 AI remains deterministic and preserves its observation-decision-command-result chain', () => {
    const left = new G3DefenseRuntime({ config: G3_DEFAULT_NORTH_WEST_CONFIG });
    const right = new G3DefenseRuntime({ config: G3_DEFAULT_NORTH_WEST_CONFIG });
    for (let tick = 0; tick < 40; tick += 1) {
      left.step();
      right.step();
    }
    expect(left.getSnapshot()).toEqual(right.getSnapshot());
    expect(left.getRuntimeTrace()).toEqual(right.getRuntimeTrace());
    const kinds = new Set(left.getRuntimeTrace().map((event) => event.kind));
    expect(kinds).toContain('OBSERVATION_EVALUATED');
    expect(kinds).toContain('DECISION_MADE');
    expect(kinds).toContain('GAMEPLAY_COMMAND_ISSUED');
    expect(kinds).toContain('GAMEPLAY_COMMAND_RESULT');
  });

  it('[G42-36-28] G4 Half Result contract remains unchanged', () => {
    const driver = new G4PlaythroughDriver({
      route: 'DIRECT_COMMAND_RUSH',
      config: G3_DEFAULT_NORTH_WEST_CONFIG,
      timingProfile: 'DEV_FAST_MATCH',
    });
    const summary = driver.runToCompletion();
    const result = driver.getRuntime().getSnapshot().result;
    expect(summary.reason).toBe('CORE_SUCCESS');
    expect(result).toEqual(expect.objectContaining({
      reason: 'CORE_SUCCESS',
      attackerScore: expect.any(Number),
      defenderScore: expect.any(Number),
      commandProgress: 1,
      attackerLosses: expect.any(Number),
      defenderLosses: expect.any(Number),
      reinforcementCount: expect.any(Number),
      aiReserveResponses: expect.any(Number),
    }));
    expect(result!.attackerScore + result!.defenderScore).toBe(1_000);
  }, 30_000);

  it('[G42-FREEZE] G4.1 pacing candidate stays frozen and unchanged during Interaction Rebase', () => {
    expect(G4_PLAYABILITY_TIMING_CANDIDATE_A).toMatchObject({
      preparationSeconds: 15,
      combatSeconds: 150,
      combatDamageMultiplier: 0.55,
      baseReinforcementCooldownSeconds: 10,
      secondaryModifiers: {
        reinforcementCpCostDelta: 2,
        cpRegenMultiplier: 0.6,
        reinforcementCooldownMultiplier: 2,
      },
    });
  });
});

function controlAt(position: Readonly<Point>, count: number): VillageControlState {
  return {
    tick: 0,
    fixedStepSeconds: 0.05,
    commandPoints: {
      BLUE: { initial: 5, current: 5, max: 10 },
      RED: { initial: 5, current: 5, max: 10 },
    },
    squads: Array.from({ length: count }, (_, index) => squadAt(`capture-${index}`, 'infantry', position)),
  };
}

function squadAt(squadId: string, role: GameplayRole, position: Readonly<Point>): SquadState {
  const maxHp = G1_ROLE_DEFINITIONS[role].maxHp;
  return {
    squadId,
    memberIds: [`${squadId}-member`],
    faction: 'BLUE',
    role,
    alive: true,
    hp: maxHp,
    maxHp,
    position: { ...position },
    order: 'IDLE',
    path: [],
    target: null,
    holdAnchor: null,
    rally: { ...position },
    cooldown: 0,
  };
}

function captureProgress(capture: ObjectiveCaptureSystem, id: 'BARRACKS'): number {
  return capture.getStates().find((state) => state.id === id)!.captureProgress;
}
