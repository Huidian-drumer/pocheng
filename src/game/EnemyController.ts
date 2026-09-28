import { CURRENT_MAP, CURRENT_SCENARIOS, UNIT_DEFINITIONS } from './constants';
import type { ObservationController } from './controllerTypes';
import type { GameCommand, ObservationView, Point, UnitType } from './types';

export class EnemyController implements ObservationController {
  private readonly cycle: UnitType[] = ['infantry', 'archer', 'infantry', 'cavalry', 'archer', 'general'];
  private lastSessionId = -1;
  private cycleIndex = 0;
  private nextWaveAt = 3;
  private nextOrderAt = 0;
  private ramIssued = false;
  private ladderIndex = 0;

  public update(state: Readonly<ObservationView>, dispatch: (command: GameCommand) => void): void {
    if (state.sessionId !== this.lastSessionId) {
      this.lastSessionId = state.sessionId; this.cycleIndex = 0; this.nextWaveAt = 3; this.nextOrderAt = 0;
      this.ramIssued = false; this.ladderIndex = 0;
    }
    if (state.status !== 'running') return;
    if (state.phase === 'attack') this.updateFortressDefense(state, dispatch);
    else this.updateSiegeAssault(state, dispatch);
  }

  private updateFortressDefense(state: Readonly<ObservationView>, dispatch: (command: GameCommand) => void): void {
    if (state.elapsed < this.nextOrderAt) return; this.nextOrderAt = state.elapsed + 1.2;
    for (const unit of state.ownUnits) {
      if (unit.layer === 'wall') continue;
      const home = [...CURRENT_MAP.strongpoints].sort((a, b) => this.distance(unit.position, a.position) - this.distance(unit.position, b.position))[0];
      const threat = state.visibleEnemies.filter((enemy) => this.distance(enemy.position, home.position) < home.radius + 110)
        .sort((a, b) => this.distance(a.position, home.position) - this.distance(b.position, home.position))[0];
      const destination = threat?.position ?? home.position;
      dispatch({ kind: 'move-unit', faction: 'enemy', unitId: unit.id, destination: { ...destination }, layer: 'ground' });
    }
  }

  private updateSiegeAssault(state: Readonly<ObservationView>, dispatch: (command: GameCommand) => void): void {
    if (!this.ramIssued && state.elapsed >= 5) { dispatch({ kind: 'deploy-siege', faction: 'enemy', siegeType: 'ram' }); this.ramIssued = true; }
    if (state.elapsed >= 14 + this.ladderIndex * 18 && this.ladderIndex < 3) {
      const sites = ['west-ladder-1', 'east-ladder-1', 'west-ladder-2'];
      dispatch({ kind: 'deploy-siege', faction: 'enemy', siegeType: 'ladder', siteId: sites[this.ladderIndex] }); this.ladderIndex += 1;
    }
    if (state.elapsed >= this.nextWaveAt) {
      const type = this.findAffordableType(state.ownCommand); if (type) {
        const points = CURRENT_SCENARIOS.defense.spawnPoints.enemy; const spawn = points[this.cycleIndex % points.length];
        dispatch({ kind: 'deploy-unit', faction: 'enemy', unitType: type, position: { ...spawn }, layer: 'ground' }); this.cycleIndex += 1;
      }
      this.nextWaveAt = state.elapsed + 7.5;
    }
    if (state.elapsed < this.nextOrderAt) return; this.nextOrderAt = state.elapsed + 1.4;
    for (const unit of state.ownUnits) {
      const destination = this.assaultDestination(state, unit.position);
      dispatch({ kind: 'move-unit', faction: 'enemy', unitId: unit.id, destination, layer: 'ground' });
    }
  }

  private assaultDestination(state: Readonly<ObservationView>, position: Point): Point {
    const a = state.strongpoints.find((point) => point.id === 'A')!;
    if (a.owner !== 'enemy') return { ...a.position };
    const front = state.strongpoints.filter((point) => point.id !== 'A' && point.owner !== 'enemy')
      .sort((left, right) => this.distance(position, left.position) - this.distance(position, right.position))[0];
    if (front) return { ...front.position };
    if (!['open', 'destroyed'].includes(state.gate.status)) return { x: CURRENT_MAP.gate.position.x, y: CURRENT_MAP.gate.position.y + 54 };
    return { ...state.objective.position };
  }

  private findAffordableType(command: number): UnitType | null {
    for (let offset = 0; offset < this.cycle.length; offset += 1) {
      const type = this.cycle[(this.cycleIndex + offset) % this.cycle.length]; if (command + 1e-6 >= UNIT_DEFINITIONS[type].cost) return type;
    }
    return null;
  }
  private distance(a: Point, b: Point): number { return Math.hypot(a.x - b.x, a.y - b.y); }
}
