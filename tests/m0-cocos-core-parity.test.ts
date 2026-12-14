import { describe, expect, it } from 'vitest';
import { FIXED_STEP_SECONDS as WEB_STEP } from '../src/game/constants';
import { Simulation as WebSimulation } from '../src/game/Simulation';
import type { GameCommand } from '../src/game/types';
import { FIXED_STEP_SECONDS as COCOS_STEP } from '../cocos-m0-spike/assets/scripts/core/constants';
import { Simulation as CocosSimulation } from '../cocos-m0-spike/assets/scripts/core/Simulation';
import { FixedStepDriver } from '../cocos-m0-spike/assets/scripts/presentation/FixedStepDriver';

const FIXED_SEED = 20260920;

function snapshot(simulation: WebSimulation | CocosSimulation, tick: number) {
  const state = simulation.getState();
  return {
    seed: FIXED_SEED,
    tick,
    status: state.status,
    units: state.units.map((unit) => ({
      id: unit.id,
      faction: unit.faction,
      type: unit.type,
      x: Number(unit.position.x.toFixed(6)),
      y: Number(unit.position.y.toFixed(6)),
      hp: Number(unit.hp.toFixed(6)),
      destination: unit.destination
        ? { x: Number(unit.destination.x.toFixed(6)), y: Number(unit.destination.y.toFixed(6)) }
        : null,
    })),
    command: {
      player: Number(state.resources.player.command.toFixed(6)),
      enemy: Number(state.resources.enemy.command.toFixed(6)),
    },
    visibility: {
      player: [...state.visibility.player.cells],
      enemy: [...state.visibility.enemy.cells],
    },
    objective: { hp: Number(state.objective.hp.toFixed(6)), owner: state.objective.owner },
    gate: { hp: Number(state.gate.hp.toFixed(6)), status: state.gate.status },
  };
}

function enqueueBoth(web: WebSimulation, cocos: CocosSimulation, command: GameCommand): void {
  web.enqueue(command);
  cocos.enqueue(command);
}

describe('M0 Cocos presentation spike', () => {
  it('keeps the copied Cocos Simulation deterministic for a fixed seed and command sequence', () => {
    expect(COCOS_STEP).toBe(WEB_STEP);
    const web = new WebSimulation();
    const cocos = new CocosSimulation();
    let tick = 0;
    const stepBoth = () => {
      web.step(WEB_STEP);
      cocos.step(COCOS_STEP);
      tick += 1;
      expect(snapshot(cocos, tick)).toEqual(snapshot(web, tick));
    };

    for (let index = 0; index < 29; index += 1) stepBoth();
    enqueueBoth(web, cocos, { kind: 'deploy-unit', faction: 'player', unitType: 'infantry', position: { x: 600, y: 585 } });
    stepBoth();
    const unitId = web.getState().units.find((unit) => unit.faction === 'player')?.id;
    expect(unitId).toBeTruthy();
    enqueueBoth(web, cocos, { kind: 'move-unit', faction: 'player', unitId: unitId!, destination: { x: 600, y: 465 }, layer: 'ground' });
    for (let index = 0; index < 160; index += 1) stepBoth();

    const player = web.getState().units.find((unit) => unit.id === unitId)!;
    expect(player.position.y).toBeLessThan(585);
    enqueueBoth(web, cocos, { kind: 'move-unit', faction: 'player', unitId: unitId!, destination: { x: 355, y: 320 }, layer: 'ground' });
    for (let index = 0; index < 220; index += 1) stepBoth();
    expect(web.getState().visibility.player.cells).toContain('explored');
    expect(snapshot(cocos, tick)).toEqual(snapshot(web, tick));
  });

  it.each([30, 60, 120])('produces the same 50 ms tick count at %i render FPS', (fps) => {
    const driver = new FixedStepDriver(WEB_STEP);
    let ticks = 0;
    for (let frame = 0; frame < fps * 10; frame += 1) {
      driver.advance(1 / fps, () => { ticks += 1; });
    }
    expect(ticks).toBe(200);
  });
});
