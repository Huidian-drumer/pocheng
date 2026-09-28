import { describe, expect, it } from 'vitest';
import { ControlSimulation } from '../src/game/g1/ControlSimulation';
import { normalizeWorldTapIntent } from '../src/game/g1/inputIntents';
import { PlayerController } from '../src/game/g1/PlayerController';
import { G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import { VILLAGE_CONTROL_FIXTURE, type VillageControlFixture } from '../src/game/g1/VillageControlFixture';
import type { CommandEnvelope, CommandResult, GameplayCommand, Point, SquadState } from '../src/game/g1/types';

function envelope(commandId: string, command: GameplayCommand): CommandEnvelope {
  return { commandId, actorId: 'local-player', faction: 'BLUE', issuedTick: 0, command };
}

function process(simulation: ControlSimulation, commandEnvelope: CommandEnvelope): CommandResult {
  const immediate = simulation.enqueue(commandEnvelope);
  if (immediate) return immediate;
  simulation.step();
  const result = simulation.drainCommandResults().find((candidate) => candidate.commandId === commandEnvelope.commandId);
  if (!result) throw new Error(`Missing result for ${commandEnvelope.commandId}.`);
  return result;
}

function cloneSquad(squad: Readonly<SquadState>, overrides: Partial<SquadState> = {}): SquadState {
  return {
    ...squad,
    ...overrides,
    memberIds: [...(overrides.memberIds ?? squad.memberIds)],
    position: { ...(overrides.position ?? squad.position) },
    path: (overrides.path ?? squad.path).map((point) => ({ ...point })),
    target: overrides.target === undefined ? (squad.target ? { ...squad.target } : null) : overrides.target,
    holdAnchor: overrides.holdAnchor === undefined ? (squad.holdAnchor ? { ...squad.holdAnchor } : null) : overrides.holdAnchor,
    rally: { ...(overrides.rally ?? squad.rally) },
  };
}

function fixtureWithSquads(squads: SquadState[]): VillageControlFixture {
  return { ...VILLAGE_CONTROL_FIXTURE, initialSquads: squads };
}

function squadAt(simulation: ControlSimulation, squadId: string): Readonly<SquadState> {
  const squad = simulation.getSnapshot().squads.find((candidate) => candidate.squadId === squadId);
  if (!squad) throw new Error(`Missing squad ${squadId}.`);
  return squad;
}

function createController(simulation: ControlSimulation): PlayerController {
  return new PlayerController(simulation.createCommandPort('local-player'), () => simulation.getSnapshot());
}

function submitIntent(simulation: ControlSimulation, controller: PlayerController, position: Point): CommandResult[] {
  controller.handleIntent({ kind: 'WORLD_TAP', position, source: 'mouse' });
  simulation.step();
  const results = simulation.drainCommandResults();
  controller.consumeResults(results);
  return results;
}

describe('G1 GameplayCommand and PlayerController', () => {
  it('accepts SELECT for a living Blue squad, keeps selection local, and rejects enemy selection', () => {
    const simulation = new ControlSimulation();
    const controller = createController(simulation);
    const before = simulation.getSnapshot();
    const blue = before.squads.find((squad) => squad.faction === 'BLUE')!;
    const red = before.squads.find((squad) => squad.faction === 'RED')!;

    const accepted = submitIntent(simulation, controller, blue.position)[0];
    expect(accepted).toMatchObject({ accepted: true, reasonCode: 'OK' });
    expect(controller.getInteractionState()).toMatchObject({
      selectedSquadId: blue.squadId,
      selectedUnitIds: blue.memberIds,
    });
    expect(simulation.getSnapshot().squads).toEqual(before.squads);

    submitIntent(simulation, controller, { x: 25, y: 25 });
    const rejected = submitIntent(simulation, controller, red.position)[0];
    expect(rejected).toMatchObject({ accepted: false, reasonCode: 'WRONG_FACTION' });
    expect(controller.getInteractionState().selectedSquadId).toBeNull();
  });

  it('moves through ground navigation over real ticks, arrives IDLE, and never teleports', () => {
    const simulation = new ControlSimulation();
    const squadId = 'blue-infantry-squad';
    const before = { ...squadAt(simulation, squadId).position };
    const target = { x: 275, y: 155 };
    expect(simulation.createCommandPort('local-player').issue('move-valid', { kind: 'MOVE', squadId, target })).toBeNull();
    expect(squadAt(simulation, squadId).position).toEqual(before);

    simulation.step();
    expect(simulation.drainCommandResults()[0]).toMatchObject({ accepted: true, reasonCode: 'OK' });
    const afterOneTick = squadAt(simulation, squadId);
    expect(afterOneTick.order).toBe('MOVING');
    expect(Math.hypot(afterOneTick.position.x - before.x, afterOneTick.position.y - before.y))
      .toBeLessThanOrEqual(G1_ROLE_DEFINITIONS.infantry.moveSpeed * 0.05 + 1e-8);

    for (let tick = 0; tick < 120 && squadAt(simulation, squadId).order !== 'IDLE'; tick += 1) simulation.step();
    expect(squadAt(simulation, squadId)).toMatchObject({ order: 'IDLE', position: target, path: [] });
  });

  it('rejects invalid and unreachable MOVE without changing squad command state', () => {
    const simulation = new ControlSimulation();
    const squadId = 'blue-infantry-squad';
    const before = cloneSquad(squadAt(simulation, squadId));
    const invalid = process(simulation, envelope('invalid-position', { kind: 'MOVE', squadId, target: { x: -10, y: -10 } }));
    expect(invalid.reasonCode).toBe('INVALID_POSITION');
    expect(squadAt(simulation, squadId)).toEqual(before);

    const unreachable = process(simulation, envelope('unreachable', {
      kind: 'MOVE', squadId, target: { ...VILLAGE_CONTROL_FIXTURE.unreachablePocket },
    }));
    expect(unreachable.reasonCode).toBe('UNREACHABLE');
    expect(squadAt(simulation, squadId)).toEqual(before);
  });

  it('accepts ATTACK intent without click-time damage, then deals damage only on fixed steps', () => {
    const baseBlue = VILLAGE_CONTROL_FIXTURE.initialSquads.find((squad) => squad.squadId === 'blue-archer-squad')!;
    const baseRed = VILLAGE_CONTROL_FIXTURE.initialSquads.find((squad) => squad.squadId === 'red-infantry-squad')!;
    const fixture = fixtureWithSquads([
      cloneSquad(baseBlue, { position: { x: 180, y: 240 } }),
      cloneSquad(baseRed, { position: { x: 300, y: 240 } }),
    ]);
    const simulation = new ControlSimulation(fixture);
    const port = simulation.createCommandPort('local-player');
    const hpBefore = squadAt(simulation, baseRed.squadId).hp;
    expect(port.issue('attack-valid', { kind: 'ATTACK', squadId: baseBlue.squadId, targetSquadId: baseRed.squadId })).toBeNull();
    expect(squadAt(simulation, baseRed.squadId).hp).toBe(hpBefore);
    simulation.step();
    expect(simulation.drainCommandResults()[0]).toMatchObject({ accepted: true, reasonCode: 'OK' });
    expect(squadAt(simulation, baseRed.squadId).hp).toBeLessThan(hpBefore);
  });

  it('rejects friendly ATTACK and missing units with formal result codes', () => {
    const simulation = new ControlSimulation();
    const friendly = process(simulation, envelope('friendly-target', {
      kind: 'ATTACK', squadId: 'blue-infantry-squad', targetSquadId: 'blue-archer-squad',
    }));
    expect(friendly).toMatchObject({ accepted: false, reasonCode: 'INVALID_TARGET' });
    const missing = process(simulation, envelope('missing-unit', { kind: 'SELECT', squadId: 'missing-squad' }));
    expect(missing).toMatchObject({ accepted: false, reasonCode: 'UNIT_NOT_FOUND' });
  });

  it('HOLD records an anchor, attacks locally without moving, and MOVE overrides it', () => {
    const blueBase = VILLAGE_CONTROL_FIXTURE.initialSquads.find((squad) => squad.squadId === 'blue-infantry-squad')!;
    const redBase = VILLAGE_CONTROL_FIXTURE.initialSquads.find((squad) => squad.squadId === 'red-infantry-squad')!;
    const blue = cloneSquad(blueBase, { position: { x: 180, y: 240 } });
    const red = cloneSquad(redBase, { position: { x: 215, y: 240 } });
    const simulation = new ControlSimulation(fixtureWithSquads([blue, red]));
    const anchor = { ...blue.position };

    expect(process(simulation, envelope('hold', { kind: 'HOLD', squadId: blue.squadId }))).toMatchObject({ accepted: true });
    expect(squadAt(simulation, blue.squadId)).toMatchObject({ order: 'HOLDING', position: anchor, holdAnchor: anchor, path: [] });
    expect(squadAt(simulation, red.squadId).hp).toBeLessThan(red.hp);
    for (let tick = 0; tick < 10; tick += 1) simulation.step();
    expect(squadAt(simulation, blue.squadId).position).toEqual(anchor);

    expect(process(simulation, envelope('hold-to-move', {
      kind: 'MOVE', squadId: blue.squadId, target: { x: 250, y: 260 },
    }))).toMatchObject({ accepted: true });
    expect(squadAt(simulation, blue.squadId)).toMatchObject({ order: 'MOVING', holdAnchor: null, target: null });
    expect(squadAt(simulation, blue.squadId).position).not.toEqual(anchor);
  });

  it('RETREAT clears combat, follows a ground path, remains damageable, and arrives IDLE at rally', () => {
    const blueBase = VILLAGE_CONTROL_FIXTURE.initialSquads.find((squad) => squad.squadId === 'blue-shield-squad')!;
    const redBase = VILLAGE_CONTROL_FIXTURE.initialSquads.find((squad) => squad.squadId === 'red-archer-squad')!;
    const blue = cloneSquad(blueBase, { position: { x: 260, y: 240 } });
    const red = cloneSquad(redBase, { position: { x: 350, y: 240 } });
    const simulation = new ControlSimulation(fixtureWithSquads([blue, red]));
    const redPort = simulation.createCommandPort('red-test-controller');
    const bluePort = simulation.createCommandPort('local-player');
    bluePort.issue('blue-attack', { kind: 'ATTACK', squadId: blue.squadId, targetSquadId: red.squadId });
    redPort.issue('red-attack', { kind: 'ATTACK', squadId: red.squadId, targetSquadId: blue.squadId });
    simulation.step();
    simulation.drainCommandResults();
    const hpBeforeRetreat = squadAt(simulation, blue.squadId).hp;

    bluePort.issue('retreat', { kind: 'RETREAT', squadId: blue.squadId });
    simulation.step();
    expect(simulation.drainCommandResults()[0]).toMatchObject({ commandId: 'retreat', accepted: true });
    const retreating = squadAt(simulation, blue.squadId);
    expect(retreating.order).toBe('RETREATING');
    expect(retreating.target).toBeNull();
    expect(retreating.position.x).toBeLessThan(260);

    for (let tick = 0; tick < 180 && squadAt(simulation, blue.squadId).order !== 'IDLE'; tick += 1) simulation.step();
    const arrived = squadAt(simulation, blue.squadId);
    expect(arrived).toMatchObject({ order: 'IDLE', position: blue.rally, path: [], target: null });
    expect(arrived.hp).toBeLessThanOrEqual(hpBeforeRetreat);
  });

  it('rejects commands for dead squads, invalid actors, and forged actor factions', () => {
    const dead = cloneSquad(VILLAGE_CONTROL_FIXTURE.initialSquads[0], { alive: false, hp: 0, order: 'DEAD' });
    const simulation = new ControlSimulation(fixtureWithSquads([dead]));
    expect(process(simulation, envelope('dead', { kind: 'HOLD', squadId: dead.squadId }))).toMatchObject({
      accepted: false, reasonCode: 'UNIT_DEAD',
    });

    const invalidActor: CommandEnvelope = {
      commandId: 'invalid-actor', actorId: 'unknown', faction: 'BLUE', issuedTick: simulation.getSnapshot().tick,
      command: { kind: 'SELECT', squadId: dead.squadId },
    };
    expect(process(simulation, invalidActor)).toMatchObject({ accepted: false, reasonCode: 'INVALID_ACTOR' });
    const forged: CommandEnvelope = {
      commandId: 'forged-faction', actorId: 'local-player', faction: 'RED', issuedTick: simulation.getSnapshot().tick,
      command: { kind: 'SELECT', squadId: dead.squadId },
    };
    expect(process(simulation, forged)).toMatchObject({ accepted: false, reasonCode: 'WRONG_FACTION' });
  });

  it.each([
    ['MOVE', { kind: 'MOVE', squadId: 'blue-infantry-squad', target: { x: 260, y: 155 } }],
    ['ATTACK', { kind: 'ATTACK', squadId: 'blue-archer-squad', targetSquadId: 'red-archer-squad' }],
    ['HOLD', { kind: 'HOLD', squadId: 'blue-shield-squad' }],
  ] as const)('makes duplicate %s command ids idempotent', (_label, command) => {
    const simulation = new ControlSimulation();
    const commandEnvelope = envelope(`duplicate-${command.kind}`, command);
    expect(simulation.enqueue(commandEnvelope)).toBeNull();
    expect(simulation.enqueue(commandEnvelope)).toMatchObject({ accepted: false, reasonCode: 'DUPLICATE_COMMAND' });
    simulation.step();
    const firstResult = simulation.drainCommandResults().find((result) => result.commandId === commandEnvelope.commandId && result.accepted);
    expect(firstResult).toBeDefined();
    const afterFirst = simulation.getSnapshot();
    expect(simulation.enqueue(commandEnvelope)).toMatchObject({ accepted: false, reasonCode: 'DUPLICATE_COMMAND' });
    expect(simulation.getSnapshot()).toEqual(afterFirst);
  });

  it('returns deep-frozen snapshots and exposes no mutable Simulation state through PlayerController', () => {
    const simulation = new ControlSimulation();
    const controller = createController(simulation);
    const snapshot = simulation.getSnapshot();
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.squads)).toBe(true);
    expect(Object.isFrozen(snapshot.squads[0].position)).toBe(true);
    expect(() => { (snapshot.squads[0] as SquadState).hp = 0; }).toThrow();
    expect(simulation.getSnapshot().squads[0].hp).toBeGreaterThan(0);
    expect('getState' in controller).toBe(false);
    expect(Object.isFrozen(controller.getInteractionState())).toBe(true);
  });

  it('normalizes mouse and touch taps to the same GameplayCommand semantics', () => {
    const run = (pointerType: 'mouse' | 'touch'): Readonly<SquadState> => {
      const simulation = new ControlSimulation();
      const controller = createController(simulation);
      const infantry = squadAt(simulation, 'blue-infantry-squad');
      submitIntent(simulation, controller, infantry.position);
      controller.handleIntent({ kind: 'SET_MODE', mode: 'MOVE' });
      controller.handleIntent(normalizeWorldTapIntent(
        { clientX: 275, clientY: 155, pointerType },
        (clientX, clientY) => ({ x: clientX, y: clientY }),
      ));
      simulation.step();
      controller.consumeResults(simulation.drainCommandResults());
      return squadAt(simulation, infantry.squadId);
    };
    const mouse = run('mouse');
    const touch = run('touch');
    expect({ order: mouse.order, position: mouse.position, path: mouse.path })
      .toEqual({ order: touch.order, position: touch.position, path: touch.path });
  });

  it('bounds the pending command queue and rejects overflow without applying it', () => {
    const simulation = new ControlSimulation();
    for (let index = 0; index < 256; index += 1) {
      expect(simulation.enqueue(envelope(`queued-${index}`, { kind: 'SELECT', squadId: 'blue-infantry-squad' }))).toBeNull();
    }
    expect(simulation.enqueue(envelope('queue-overflow', { kind: 'SELECT', squadId: 'blue-infantry-squad' })))
      .toMatchObject({ accepted: false, reasonCode: 'COMMAND_NOT_ALLOWED' });
  });
});
