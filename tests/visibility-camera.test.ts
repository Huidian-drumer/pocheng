import { describe, expect, it } from 'vitest';
import { CameraController } from '../src/camera/CameraController';
import { FIXED_STEP_SECONDS, PHASE_INTRO_SECONDS, PHASE_RESULT_SECONDS } from '../src/game/constants';
import { Simulation } from '../src/game/Simulation';
import type { BattleState } from '../src/game/types';

function tick(simulation: Simulation, count = 1): void { for (let i = 0; i < count; i += 1) simulation.step(FIXED_STEP_SECONDS); }
function start(simulation: Simulation): void { tick(simulation, Math.ceil(PHASE_INTRO_SECONDS / FIXED_STEP_SECONDS) + 1); }
function defense(simulation: Simulation): void { start(simulation); (simulation.getState() as BattleState).objective.hp = 0; tick(simulation); tick(simulation, Math.ceil(PHASE_RESULT_SECONDS / FIXED_STEP_SECONDS) + 1); tick(simulation, Math.ceil(PHASE_INTRO_SECONDS / FIXED_STEP_SECONDS) + 1); }

describe('MAP-01 visibility, camera and fortifications', () => {
  it('keeps camera motion separate from Simulation visibility', () => {
    const simulation = new Simulation(); start(simulation);
    const camera = new CameraController(); const view = simulation.getPlayerView(); camera.update(view);
    const before = view.visibility.cells.join(',');
    camera.handle({ kind: 'camera-pan', delta: { x: 0, y: -450 } }, view);
    camera.handle({ kind: 'camera-zoom', factor: 0.7 }, view);
    for (let i = 0; i < 20; i += 1) camera.update(view);
    expect(camera.getState().center.y).toBeLessThan(400);
    expect(simulation.getPlayerView().visibility.cells.join(',')).toBe(before);
  });

  it('uses light three-state fog and strongpoint vision sources', () => {
    const simulation = new Simulation(); start(simulation);
    const cells = new Set(simulation.getPlayerView().visibility.cells);
    expect(cells.has('visible')).toBe(true);
    expect(cells.has('unexplored')).toBe(true);
    expect(simulation.getPlayerView().visibleEnemyCount).toBe(0);
  });

  it('allows four defense fortifications in preparation and controlled forward points', () => {
    const simulation = new Simulation(); defense(simulation);
    const positions = [{ x: 285, y: 285 }, { x: 430, y: 285 }, { x: 770, y: 285 }, { x: 915, y: 285 }];
    const types = ['cover', 'stakes', 'barricade', 'cover'] as const;
    positions.forEach((position, index) => { simulation.enqueue({ kind: 'choose-fortification', fortificationType: types[index] }); simulation.enqueue({ kind: 'map-click', position }); tick(simulation); });
    expect(simulation.getState().fortifications.filter((item) => item.faction === 'player')).toHaveLength(4);
  });

  it('lets real defense weapons damage an unescorted ram', () => {
    const simulation = new Simulation(); start(simulation);
    (simulation.getState() as BattleState).resources.player.command = 10;
    simulation.enqueue({ kind: 'deploy-siege', faction: 'player', siegeType: 'ram' }); tick(simulation);
    const ram = simulation.getState().siegeWeapons[0]; const maxHp = ram.maxHp;
    tick(simulation, 420);
    expect(ram.hp).toBeLessThan(maxHp);
  });
});
