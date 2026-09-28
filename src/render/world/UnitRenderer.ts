import { UNIT_DEFINITIONS } from '../../game/constants';
import type { BattleViewState, SimulationEvent, UnitState } from '../../game/types';
import { drawGroundShadow, FACTION_COLORS, WORLD_COLORS } from './paint';
import { project } from './projection';

export class UnitRenderer {
  constructor(private readonly context: CanvasRenderingContext2D) {}

  public renderUnits(state: Readonly<BattleViewState>): void {
    const units = [...state.units].sort((a, b) => project(a.position, a.layer === 'wall' ? 28 : 0).y - project(b.position, b.layer === 'wall' ? 28 : 0).y);
    for (const unit of units) this.drawUnit(unit, unit.id === state.selectedUnitId);
  }

  public renderEffects(state: Readonly<BattleViewState>, events: SimulationEvent[]): void {
    const ctx = this.context;
    for (const event of events) {
      const age = state.elapsed - event.at;
      const lifetime = event.kind === 'death' || event.kind === 'fortification-destroyed' ? 0.75 : 0.42;
      const opacity = Math.max(0, 1 - age / lifetime);
      if (opacity <= 0) continue;
      ctx.save(); ctx.globalAlpha = opacity;
      if (event.kind === 'attack' || event.kind === 'fortification-hit') {
        const source = project(event.source, 22);
        const target = project(event.target, 18);
        const gradient = ctx.createLinearGradient(source.x, source.y, target.x, target.y);
        gradient.addColorStop(0, FACTION_COLORS[event.faction].light);
        gradient.addColorStop(1, '#fff3a4');
        ctx.strokeStyle = gradient; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(source.x, source.y); ctx.quadraticCurveTo((source.x + target.x) / 2, Math.min(source.y, target.y) - 18, target.x, target.y); ctx.stroke();
        ctx.fillStyle = '#fff1a8'; ctx.font = '900 14px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(`-${event.damage}`, target.x, target.y - 21 - age * 24);
        if (age < 0.14) {
          ctx.fillStyle = 'rgba(255, 248, 197, 0.55)'; ctx.beginPath(); ctx.arc(target.x, target.y, 17 - age * 54, 0, Math.PI * 2); ctx.fill();
        }
      } else if (event.kind === 'deploy') {
        const point = project(event.position);
        ctx.strokeStyle = FACTION_COLORS[event.faction].light; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(point.x, point.y, 26 - age * 22, 10 - age * 8, 0, 0, Math.PI * 2); ctx.stroke();
      } else if (event.kind === 'death' || event.kind === 'fortification-destroyed') {
        const point = project(event.position);
        ctx.translate(point.x, point.y);
        for (let index = 0; index < 7; index += 1) {
          const angle = index * 0.91;
          ctx.save(); ctx.rotate(angle); ctx.fillStyle = index % 2 ? FACTION_COLORS[event.faction].base : WORLD_COLORS.woodMid;
          ctx.fillRect(8 + index * 2, -3, 14, 6); ctx.restore();
        }
      }
      ctx.restore();
    }
  }

  public renderLastKnown(state: Readonly<BattleViewState>): void {
    const ctx = this.context;
    for (const contact of state.visibility.lastKnownContacts) {
      const opacity = Math.max(0, Math.min(1, (contact.expiresAt - state.elapsed) / 2.5));
      if (opacity <= 0) continue;
      const point = project(contact.position);
      const radius = UNIT_DEFINITIONS[contact.type].radius;
      ctx.save(); ctx.globalAlpha = opacity * 0.56; ctx.translate(point.x, point.y);
      ctx.fillStyle = 'rgba(213, 229, 221, 0.28)'; ctx.strokeStyle = '#ecf4e8'; ctx.lineWidth = 2;
      ctx.setLineDash([4, 5]); ctx.beginPath(); ctx.ellipse(0, 0, radius + 8, (radius + 8) * 0.43, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.setLineDash([]); ctx.fillStyle = '#f4f7e9'; ctx.font = '900 10px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('最后目击', 0, radius + 20); ctx.restore();
    }
  }

  private drawUnit(unit: UnitState, selected: boolean): void {
    const ctx = this.context;
    const definition = UNIT_DEFINITIONS[unit.type];
    const colors = FACTION_COLORS[unit.faction];
    const radius = definition.radius;
    const base = project(unit.position, unit.layer === 'wall' ? 28 : 0);
    const scale = unit.type === 'general' ? 1.17 : 1;

    if (selected) {
      ctx.save(); ctx.translate(base.x, base.y);
      ctx.fillStyle = 'rgba(255, 220, 86, 0.19)'; ctx.strokeStyle = '#ffe681'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(0, 2, radius + 13, (radius + 13) * 0.42, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    drawGroundShadow(ctx, base, radius * 1.1, radius * 0.36, 0.95);
    ctx.save(); ctx.translate(base.x, base.y); ctx.scale(scale, scale);

    if (unit.type === 'cavalry') this.drawCavalry(radius, colors);
    else this.drawSoldier(unit.type, radius, colors);

    if (unit.type === 'general') {
      ctx.strokeStyle = WORLD_COLORS.gold; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(0, 1, radius + 9, (radius + 9) * 0.42, 0, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
    if (unit.layer === 'wall') {
      ctx.save(); ctx.fillStyle = 'rgba(28,36,34,0.78)'; ctx.font = '900 8px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('墙层', base.x, base.y + 16); ctx.restore();
    }
    this.drawHealthBar(base.x - radius - 5, base.y - radius * 2.45 - 16, radius * 2 + 10, unit.hp / unit.maxHp);
  }

  private drawSoldier(type: UnitState['type'], radius: number, colors: { base: string; light: string; dark: string }): void {
    const ctx = this.context;
    const bodyHeight = radius * 1.25;
    // Legs and boots.
    ctx.strokeStyle = '#4a3a31'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-5, -2); ctx.lineTo(-6, 7); ctx.moveTo(5, -2); ctx.lineTo(7, 7); ctx.stroke();
    // Toy-piece torso, lit from upper left.
    const torso = ctx.createLinearGradient(-radius, -bodyHeight, radius, 2);
    torso.addColorStop(0, colors.light); torso.addColorStop(0.35, colors.base); torso.addColorStop(1, colors.dark);
    ctx.fillStyle = torso; ctx.strokeStyle = colors.light; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(-radius * 0.58, -bodyHeight); ctx.quadraticCurveTo(0, -bodyHeight - 6, radius * 0.58, -bodyHeight);
    ctx.lineTo(radius * 0.72, 1); ctx.quadraticCurveTo(0, 6, -radius * 0.72, 1); ctx.closePath(); ctx.fill(); ctx.stroke();
    // Head and helmet.
    ctx.fillStyle = '#f0c796'; ctx.beginPath(); ctx.arc(0, -bodyHeight - radius * 0.45, radius * 0.42, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = colors.dark; ctx.beginPath(); ctx.arc(0, -bodyHeight - radius * 0.52, radius * 0.46, Math.PI, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.beginPath(); ctx.arc(-radius * 0.12, -bodyHeight - radius * 0.63, radius * 0.14, 0, Math.PI * 2); ctx.fill();

    if (type === 'infantry') {
      // Thick shield and short sword.
      ctx.fillStyle = colors.base; ctx.strokeStyle = '#f8edcd'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-radius * 0.92, -bodyHeight * 0.86); ctx.lineTo(-radius * 0.28, -bodyHeight * 0.98);
      ctx.lineTo(-radius * 0.28, -bodyHeight * 0.22); ctx.quadraticCurveTo(-radius * 0.62, 3, -radius * 0.92, -bodyHeight * 0.24); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#f0e8d1'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(radius * 0.43, -bodyHeight * 0.77); ctx.lineTo(radius * 0.94, -bodyHeight * 1.38); ctx.stroke();
      ctx.fillStyle = WORLD_COLORS.gold; ctx.beginPath(); ctx.moveTo(radius * 0.91, -bodyHeight * 1.42); ctx.lineTo(radius * 1.06, -bodyHeight * 1.2); ctx.lineTo(radius * 0.84, -bodyHeight * 1.25); ctx.closePath(); ctx.fill();
    } else if (type === 'archer') {
      ctx.strokeStyle = '#5a3a24'; ctx.lineWidth = 3; ctx.beginPath();
      ctx.arc(radius * 0.35, -bodyHeight * 0.65, radius * 0.62, -Math.PI * 0.63, Math.PI * 0.63); ctx.stroke();
      ctx.strokeStyle = '#efe5c2'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(radius * 0.06, -bodyHeight * 1.18); ctx.lineTo(radius * 0.06, -bodyHeight * 0.12); ctx.stroke();
      ctx.strokeStyle = '#e5d8b5'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-radius * 0.52, -bodyHeight * 0.56); ctx.lineTo(radius * 0.78, -bodyHeight * 0.56); ctx.stroke();
    } else {
      // General: cape, crest and spear silhouette.
      ctx.fillStyle = '#743846'; ctx.beginPath(); ctx.moveTo(-radius * 0.68, -bodyHeight * 0.9); ctx.lineTo(-radius * 1.0, 3); ctx.lineTo(radius * 0.1, 1); ctx.closePath(); ctx.fill();
      ctx.fillStyle = WORLD_COLORS.gold; ctx.beginPath(); ctx.moveTo(-radius * 0.36, -bodyHeight - radius * 0.92);
      ctx.lineTo(-radius * 0.1, -bodyHeight - radius * 1.18); ctx.lineTo(radius * 0.1, -bodyHeight - radius * 0.92); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#f2e6c7'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(radius * 0.5, -bodyHeight * 0.72); ctx.lineTo(radius * 0.82, -bodyHeight * 1.72); ctx.stroke();
      ctx.fillStyle = WORLD_COLORS.gold; ctx.beginPath(); ctx.moveTo(radius * 0.82, -bodyHeight * 1.82); ctx.lineTo(radius * 1.02, -bodyHeight * 1.52); ctx.lineTo(radius * 0.7, -bodyHeight * 1.58); ctx.closePath(); ctx.fill();
    }
  }

  private drawCavalry(radius: number, colors: { base: string; light: string; dark: string }): void {
    const ctx = this.context;
    // Horse legs and body.
    ctx.strokeStyle = '#5b4030'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-radius * 0.55, -4); ctx.lineTo(-radius * 0.68, 8); ctx.moveTo(radius * 0.48, -3); ctx.lineTo(radius * 0.62, 8); ctx.stroke();
    const horse = ctx.createLinearGradient(-radius, -radius, radius, radius);
    horse.addColorStop(0, '#d09a62'); horse.addColorStop(1, '#754a34');
    ctx.fillStyle = horse; ctx.strokeStyle = '#efd0a0'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.ellipse(0, -radius * 0.55, radius * 0.95, radius * 0.52, -0.06, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#a56f48'; ctx.beginPath(); ctx.moveTo(radius * 0.5, -radius * 0.72); ctx.lineTo(radius * 0.8, -radius * 1.48);
    ctx.quadraticCurveTo(radius * 1.2, -radius * 1.62, radius * 1.2, -radius * 1.18); ctx.lineTo(radius * 0.84, -radius * 0.68); ctx.closePath(); ctx.fill();
    ctx.fillStyle = colors.base; ctx.beginPath(); ctx.roundRect(-radius * 0.35, -radius * 1.65, radius * 0.72, radius * 0.82, 4); ctx.fill();
    ctx.fillStyle = '#efc796'; ctx.beginPath(); ctx.arc(0, -radius * 1.86, radius * 0.32, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = colors.dark; ctx.beginPath(); ctx.arc(0, -radius * 1.93, radius * 0.35, Math.PI, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#f0e4c3'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-radius * 0.2, -radius * 1.48); ctx.lineTo(radius * 0.85, -radius * 2.05); ctx.stroke();
  }

  private drawHealthBar(x: number, y: number, width: number, ratio: number): void {
    const ctx = this.context;
    ctx.fillStyle = 'rgba(25, 34, 34, 0.86)'; ctx.beginPath(); ctx.roundRect(x, y, width, 7, 4); ctx.fill();
    ctx.fillStyle = ratio > 0.55 ? '#75e495' : ratio > 0.25 ? '#f0c85d' : '#f16c62';
    ctx.beginPath(); ctx.roundRect(x + 2, y + 2, Math.max(0, (width - 4) * ratio), 3, 2); ctx.fill();
  }
}
