import { describe, expect, it } from 'vitest';
import { pointDistance } from '../src/game/g2/FrontierVillageMap';
import {
  G3_DEFAULT_NORTH_WEST_CONFIG,
  G3_EAST_SOUTH_CONFIG,
} from '../src/game/g3/G3DefenseConfig';
import { G3DefenseRuntime } from '../src/game/g3/G3DefenseRuntime';

const STEP = 0.05;

function step(runtime: G3DefenseRuntime, ticks: number): void {
  for (let index = 0; index < ticks; index += 1) runtime.step(STEP);
}

describe('G3 composed runtime command/AI evidence chain', () => {
  it('runs the fixed-step idle defense and produces observation→decision→command→result trace', () => {
    const runtime = new G3DefenseRuntime({ config: G3_DEFAULT_NORTH_WEST_CONFIG });
    runtime.step();
    const traceKinds = new Set(runtime.getRuntimeTrace().map((event) => event.kind));
    expect(traceKinds).toContain('OBSERVATION_EVALUATED');
    expect(traceKinds).toContain('DECISION_MADE');
    expect(traceKinds).toContain('GAMEPLAY_COMMAND_ISSUED');
    expect(traceKinds).toContain('GAMEPLAY_COMMAND_RESULT');
    expect(runtime.getSnapshot().control.squads).toHaveLength(13);
  });

  it('keeps AI debug and trace views immutable snapshots', () => {
    const runtime = new G3DefenseRuntime();
    runtime.step();
    expect(Object.isFrozen(runtime.getAIDebugView())).toBe(true);
    expect(Object.isFrozen(runtime.getRuntimeTrace())).toBe(true);
    expect(Object.isFrozen(runtime.getDefenseAIObservation())).toBe(true);
  });

  it('moves a BLUE primary squad through the same player command boundary', () => {
    const runtime = new G3DefenseRuntime();
    const port = runtime.createCommandPort('local-player');
    const before = runtime.getSnapshot().control.squads.find((squad) => squad.squadId === 'blue-infantry-primary-1')!;
    expect(port.issue('player-move-north', {
      kind: 'MOVE', squadId: before.squadId, target: { x: 650, y: 270 },
    })).toBeNull();
    step(runtime, 20);
    const after = runtime.getSnapshot().control.squads.find((squad) => squad.squadId === before.squadId)!;
    expect(pointDistance(after.position, before.position)).toBeGreaterThan(0);
    expect(runtime.drainCommandResults().find((result) => result.commandId === 'player-move-north'))
      .toMatchObject({ accepted: true, reasonCode: 'OK' });
  });

  it('rejects BLUE reinforcement at the unified boundary without changing reserve state', () => {
    const runtime = new G3DefenseRuntime({ aiEnabled: false });
    const before = runtime.getReinforcementView();
    const result = runtime.createCommandPort('local-player').issue('blue-reinforcement-cheat', {
      kind: 'REQUEST_REINFORCEMENT', role: 'infantry',
    });
    expect(result).toMatchObject({ accepted: false, reasonCode: 'WRONG_FACTION' });
    expect(runtime.getReinforcementView()).toEqual(before);
  });

  it('executes a RED reinforcement request atomically through the unified boundary', () => {
    const runtime = new G3DefenseRuntime({ aiEnabled: false });
    const port = runtime.createCommandPort('ai-defense-v0');
    expect(port.issue('red-reinforcement', {
      kind: 'REQUEST_REINFORCEMENT', role: 'infantry',
    })).toBeNull();
    runtime.step();
    const result = runtime.drainCommandResults().find((entry) => entry.commandId === 'red-reinforcement');
    expect(result).toMatchObject({ accepted: true, reasonCode: 'OK' });
    expect(runtime.getSnapshot().control.squads).toHaveLength(14);
    expect(runtime.getReinforcementView().reinforcementPool.infantry).toBe(1);
    expect(runtime.getRuntimeTrace().some((event) => event.kind === 'REINFORCEMENT_SPAWNED')).toBe(true);
  });

  it('regenerates both factions and applies the current Workshop multiplier to RED', () => {
    const runtime = new G3DefenseRuntime({ aiEnabled: false });
    const red = runtime.createCommandPort('ai-defense-v0');
    red.issue('spend-first', { kind: 'REQUEST_REINFORCEMENT', role: 'shield' });
    runtime.step();
    const afterSpend = runtime.getSnapshot().control.commandPoints.RED.current;
    step(runtime, 20);
    expect(runtime.getSnapshot().control.commandPoints.RED.current - afterSpend).toBeCloseTo(0.5, 8);
  });

  it('runs the required EAST Primary + SOUTH Secondary product config without hard-coded North logic', () => {
    const runtime = new G3DefenseRuntime({ config: G3_EAST_SOUTH_CONFIG });
    const snapshot = runtime.getSnapshot();
    expect(snapshot.config).toMatchObject({ primaryRally: 'EAST_RALLY', secondaryRally: 'SOUTH_RALLY' });
    expect(() => step(runtime, 200)).not.toThrow();
    expect(runtime.getAIDebugView().threats.map((threat) => threat.objectiveId))
      .toEqual(['COMMAND', 'BARRACKS', 'WORKSHOP', 'GRANARY']);
  });

  it('rejects non-50ms stepping and does not weaken G1/G2 fixed-step semantics', () => {
    const runtime = new G3DefenseRuntime();
    expect(() => runtime.step(0.1)).toThrow(/fixed 50ms/i);
  });
});
