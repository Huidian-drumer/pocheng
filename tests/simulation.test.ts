import { describe, expect, it } from 'vitest';
import { FIXED_STEP_SECONDS, PHASE_INTRO_SECONDS, PHASE_RESULT_SECONDS } from '../src/game/constants';
import { Simulation } from '../src/game/Simulation';
import type { BattleState } from '../src/game/types';

function tick(simulation: Simulation, count = 1): void { for (let i = 0; i < count; i += 1) simulation.step(FIXED_STEP_SECONDS); }
function startAttack(simulation: Simulation): void { tick(simulation, Math.ceil(PHASE_INTRO_SECONDS / FIXED_STEP_SECONDS) + 1); }

describe('MAP-01 frozen Simulation', () => {
  it('starts with a defender garrison but no attackable attacker camp', () => {
    const state = new Simulation().getState();
    expect(state.phase).toBe('attack');
    expect(state.objective.owner).toBe('enemy');
    expect(state.units.filter((unit) => unit.faction === 'enemy').length).toBeGreaterThanOrEqual(6);
    expect(state.units.some((unit) => unit.layer === 'wall')).toBe(true);
  });

  it('deploys through a command and spends finite reserves atomically', () => {
    const simulation = new Simulation(); startAttack(simulation);
    const beforeUnits = simulation.getState().units.length;
    simulation.enqueue({ kind: 'choose-deployment', unitType: 'infantry' });
    simulation.enqueue({ kind: 'map-click', position: { x: 600, y: 585 } }); tick(simulation);
    const state = simulation.getState();
    expect(state.units).toHaveLength(beforeUnits + 1);
    expect(state.resources.player.command).toBeGreaterThanOrEqual(3);
    expect(state.resources.player.command).toBeLessThan(3.1);
    expect(state.resources.player.reserves.infantry).toBe(24);
  });

  it('rejects an illegal deployment without charging command or reserve', () => {
    const simulation = new Simulation(); startAttack(simulation);
    const before = { command: simulation.getState().resources.player.command, reserve: simulation.getState().resources.player.reserves.infantry };
    simulation.enqueue({ kind: 'choose-deployment', unitType: 'infantry' });
    simulation.enqueue({ kind: 'map-click', position: { x: 600, y: 320 } }); tick(simulation);
    expect(simulation.getState().resources.player.command - before.command).toBeCloseTo(0.025, 3);
    expect(simulation.getState().resources.player.reserves.infantry).toBe(before.reserve);
    expect(simulation.getState().feedback.message).toContain('未扣军令');
  });

  it('captures A and activates stable vision/logistics', () => {
    const simulation = new Simulation(); startAttack(simulation);
    simulation.enqueue({ kind: 'deploy-unit', faction: 'player', unitType: 'infantry', position: { x: 600, y: 585 } }); tick(simulation);
    const unit = simulation.getState().units.find((item) => item.faction === 'player')!;
    simulation.enqueue({ kind: 'move-unit', faction: 'player', unitId: unit.id, destination: { x: 600, y: 465 }, layer: 'ground' });
    tick(simulation, 260);
    const point = simulation.getState().strongpoints.find((item) => item.id === 'A')!;
    expect(point.owner).toBe('player');
    expect(point.status).toBe('player-controlled');
    expect(simulation.getState().visibility.player.sources.some((source) => source.radius === point.visionRadius)).toBe(true);
  });

  it('creates a real ladder wall access without teleporting the unit', () => {
    const simulation = new Simulation(); startAttack(simulation);
    (simulation.getState() as BattleState).defenseWeapons = [];
    (simulation.getState() as BattleState).units = [];
    simulation.enqueue({ kind: 'deploy-siege', faction: 'player', siegeType: 'ladder', siteId: 'west-ladder-1' }); tick(simulation, 330);
    expect(simulation.getState().siegeWeapons.find((item) => item.siteId === 'west-ladder-1')?.status).toBe('active');
    simulation.enqueue({ kind: 'deploy-unit', faction: 'player', unitType: 'infantry', position: { x: 520, y: 585 } }); tick(simulation);
    const unit = simulation.getState().units.find((item) => item.faction === 'player')!;
    simulation.enqueue({ kind: 'move-unit', faction: 'player', unitId: unit.id, destination: { x: 315, y: 188 }, layer: 'wall' }); tick(simulation);
    expect(unit.navigationPath.length).toBeGreaterThan(0);
    expect(unit.layer).toBe('ground');
    tick(simulation, 500);
    expect(unit.layer).toBe('wall');
  });

  it('rebuilds every runtime subsystem for DEFENSE', () => {
    const simulation = new Simulation(); startAttack(simulation);
    const attackSession = simulation.getState().sessionId;
    (simulation.getState() as BattleState).gate.status = 'destroyed';
    (simulation.getState() as BattleState).gate.hp = 0;
    (simulation.getState() as BattleState).objective.hp = 0;
    tick(simulation); tick(simulation, Math.ceil(PHASE_RESULT_SECONDS / FIXED_STEP_SECONDS) + 1);
    const state = simulation.getState();
    expect(state.phase).toBe('defense');
    expect(state.sessionId).toBeGreaterThan(attackSession);
    expect(state.gate.status).toBe('closed');
    expect(state.gate.hp).toBe(state.gate.maxHp);
    expect(state.siegeWeapons).toHaveLength(0);
    expect(state.strongpoints.every((point) => point.owner === 'player')).toBe(true);
    expect(state.resources.player.command).toBe(5);
  });
});
