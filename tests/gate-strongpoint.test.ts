import { describe, expect, it } from 'vitest';
import { FIXED_STEP_SECONDS, PHASE_INTRO_SECONDS, PHASE_RESULT_SECONDS } from '../src/game/constants';
import { Simulation } from '../src/game/Simulation';
import type { BattleState } from '../src/game/types';

function tick(simulation: Simulation, count = 1): void { for (let i = 0; i < count; i += 1) simulation.step(FIXED_STEP_SECONDS); }
function reachDefensePreparation(simulation: Simulation): void {
  tick(simulation, Math.ceil(PHASE_INTRO_SECONDS / FIXED_STEP_SECONDS) + 1);
  (simulation.getState() as BattleState).objective.hp = 0; tick(simulation);
  tick(simulation, Math.ceil(PHASE_RESULT_SECONDS / FIXED_STEP_SECONDS) + 1);
  tick(simulation, Math.ceil(PHASE_INTRO_SECONDS / FIXED_STEP_SECONDS) + 1);
}

describe('MAP-01 gate and counterattack rules', () => {
  it('opens over time and becomes a bidirectional topology change', () => {
    const simulation = new Simulation(); reachDefensePreparation(simulation);
    simulation.enqueue({ kind: 'gate-control', action: 'open' }); tick(simulation);
    expect(simulation.getState().gate.status).toBe('opening');
    tick(simulation, 60);
    expect(simulation.getState().gate.status).toBe('open');
  });

  it('emergency closes while friendly troops remain outside', () => {
    const simulation = new Simulation(); reachDefensePreparation(simulation);
    simulation.enqueue({ kind: 'deploy-unit', faction: 'player', unitType: 'infantry', position: { x: 355, y: 320 }, layer: 'ground' }); tick(simulation);
    const outside = simulation.getState().units.find((unit) => unit.faction === 'player' && unit.position.y > 250)!;
    simulation.enqueue({ kind: 'gate-control', action: 'open' }); tick(simulation, 62);
    const hpBefore = simulation.getState().gate.hp;
    simulation.enqueue({ kind: 'gate-control', action: 'emergency-close' }); tick(simulation, 70);
    expect(simulation.getState().gate.status).toBe('damaged');
    expect(simulation.getState().gate.hp).toBeLessThan(hpBefore);
    expect(simulation.getState().units.some((unit) => unit.id === outside.id && unit.position.y > 250)).toBe(true);
  });

  it('repairs gradually with a reduced repair cap', () => {
    const simulation = new Simulation(); reachDefensePreparation(simulation);
    const state = simulation.getState() as BattleState;
    state.gate.hp = 700; state.gate.status = 'damaged'; state.gate.lastDamagedAt = -99;
    simulation.enqueue({ kind: 'gate-control', action: 'repair' }); tick(simulation);
    expect(simulation.getState().gate.status).toBe('repairing');
    const cap = simulation.getState().gate.repairCap;
    tick(simulation, 40);
    expect(simulation.getState().gate.hp).toBeGreaterThan(700);
    expect(cap).toBeLessThan(simulation.getState().gate.maxHp);
  });
});
