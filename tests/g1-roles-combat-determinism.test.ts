import { describe, expect, it } from 'vitest';
import { ControlSimulation } from '../src/game/g1/ControlSimulation';
import { G1_ACTIVE_ROLES, G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import { VILLAGE_CONTROL_FIXTURE, type VillageControlFixture } from '../src/game/g1/VillageControlFixture';
import type {
  CommandEnvelope,
  ControlFaction,
  GameplayCommand,
  GameplayRole,
  Point,
  SquadState,
} from '../src/game/g1/types';

function createSquad(
  squadId: string,
  faction: ControlFaction,
  role: GameplayRole,
  position: Point,
  overrides: Partial<SquadState> = {},
): SquadState {
  const definition = G1_ROLE_DEFINITIONS[role];
  const rally = faction === 'BLUE' ? VILLAGE_CONTROL_FIXTURE.blueRally : VILLAGE_CONTROL_FIXTURE.redRally;
  return {
    squadId,
    faction,
    role,
    memberIds: Array.from({ length: definition.maxMembers }, (_, index) => `${squadId}-member-${index + 1}`),
    alive: true,
    hp: definition.maxHp,
    maxHp: definition.maxHp,
    position: { ...position },
    order: 'IDLE',
    path: [],
    target: null,
    holdAnchor: null,
    rally: { ...rally },
    cooldown: 0,
    ...overrides,
  };
}

function fixtureWithSquads(squads: SquadState[]): VillageControlFixture {
  return { ...VILLAGE_CONTROL_FIXTURE, initialSquads: squads };
}

function findSquad(simulation: ControlSimulation, squadId: string): Readonly<SquadState> {
  const squad = simulation.getSnapshot().squads.find((candidate) => candidate.squadId === squadId);
  if (!squad) throw new Error(`Missing squad ${squadId}.`);
  return squad;
}

describe('G1 roles, combat lifecycle, and determinism', () => {
  it.each(G1_ACTIVE_ROLES)('%s loads, moves, attacks, dies, and stops updating', (role) => {
    const moving = createSquad(`blue-${role}-moving`, 'BLUE', role, { x: 100, y: 100 });
    const movementSimulation = new ControlSimulation(fixtureWithSquads([moving]));
    movementSimulation.createCommandPort('local-player').issue('move', {
      kind: 'MOVE', squadId: moving.squadId, target: { x: 180, y: 100 },
    });
    movementSimulation.step();
    expect(movementSimulation.drainCommandResults()[0]).toMatchObject({ accepted: true, reasonCode: 'OK' });
    expect(findSquad(movementSimulation, moving.squadId).position.x).toBeGreaterThan(100);

    const attacker = createSquad(`blue-${role}-attacker`, 'BLUE', role, { x: 100, y: 220 });
    const target = createSquad('red-target', 'RED', 'infantry', { x: 125, y: 220 }, { hp: 1 });
    const attackSimulation = new ControlSimulation(fixtureWithSquads([attacker, target]));
    attackSimulation.createCommandPort('local-player').issue('attack', {
      kind: 'ATTACK', squadId: attacker.squadId, targetSquadId: target.squadId,
    });
    expect(findSquad(attackSimulation, target.squadId).hp).toBe(1);
    attackSimulation.step();
    expect(attackSimulation.drainCommandResults()[0]).toMatchObject({ accepted: true, reasonCode: 'OK' });
    expect(findSquad(attackSimulation, target.squadId)).toMatchObject({ alive: false, hp: 0, order: 'DEAD', path: [] });
    attackSimulation.step();
    expect(findSquad(attackSimulation, attacker.squadId).order).toBe('IDLE');

    const victim = createSquad(`blue-${role}-victim`, 'BLUE', role, { x: 300, y: 220 }, { hp: 1 });
    const killer = createSquad('red-killer', 'RED', 'archer', { x: 325, y: 220 });
    const deathSimulation = new ControlSimulation(fixtureWithSquads([victim, killer]));
    deathSimulation.createCommandPort('red-test-controller').issue('kill', {
      kind: 'ATTACK', squadId: killer.squadId, targetSquadId: victim.squadId,
    });
    deathSimulation.step();
    deathSimulation.drainCommandResults();
    const dead = findSquad(deathSimulation, victim.squadId);
    expect(dead).toMatchObject({ alive: false, order: 'DEAD', hp: 0, path: [], target: null });
    const deathPosition = { ...dead.position };
    deathSimulation.createCommandPort('local-player').issue('dead-hold', { kind: 'HOLD', squadId: victim.squadId });
    deathSimulation.step();
    expect(deathSimulation.drainCommandResults()[0]).toMatchObject({ accepted: false, reasonCode: 'UNIT_DEAD' });
    for (let tick = 0; tick < 20; tick += 1) deathSimulation.step();
    expect(findSquad(deathSimulation, victim.squadId)).toMatchObject({
      alive: false, order: 'DEAD', position: deathPosition, path: [], target: null,
    });
  });

  it('produces identical state and results for the same envelopes and fixed tick sequence', () => {
    const left = new ControlSimulation();
    const right = new ControlSimulation();
    const commands: Array<{ tick: number; envelope: CommandEnvelope }> = [
      {
        tick: 0,
        envelope: makeEnvelope('move-blue', 'local-player', 'BLUE', {
          kind: 'MOVE', squadId: 'blue-infantry-squad', target: { x: 280, y: 150 },
        }),
      },
      {
        tick: 0,
        envelope: makeEnvelope('hold-red', 'red-test-controller', 'RED', {
          kind: 'HOLD', squadId: 'red-shield-squad',
        }),
      },
      {
        tick: 25,
        envelope: makeEnvelope('attack-blue', 'local-player', 'BLUE', {
          kind: 'ATTACK', squadId: 'blue-archer-squad', targetSquadId: 'red-archer-squad',
        }),
      },
      {
        tick: 40,
        envelope: makeEnvelope('retreat-blue', 'local-player', 'BLUE', {
          kind: 'RETREAT', squadId: 'blue-infantry-squad',
        }),
      },
    ];

    const leftResults = runSequence(left, commands, 180);
    const rightResults = runSequence(right, commands, 180);
    expect(rightResults).toEqual(leftResults);
    expect(right.getSnapshot()).toEqual(left.getSnapshot());
  });
});

function makeEnvelope(
  commandId: string,
  actorId: string,
  faction: ControlFaction,
  command: GameplayCommand,
): CommandEnvelope {
  return { commandId, actorId, faction, issuedTick: 0, command };
}

function runSequence(
  simulation: ControlSimulation,
  commands: Array<{ tick: number; envelope: CommandEnvelope }>,
  totalTicks: number,
): ReturnType<ControlSimulation['drainCommandResults']> {
  const results: ReturnType<ControlSimulation['drainCommandResults']> = [];
  for (let tick = 0; tick < totalTicks; tick += 1) {
    for (const scheduled of commands.filter((item) => item.tick === tick)) simulation.enqueue(scheduled.envelope);
    simulation.step();
    results.push(...simulation.drainCommandResults());
  }
  return results;
}
