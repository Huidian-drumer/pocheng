import { CURRENT_MAP, FORTIFICATION_DEFINITIONS, SIEGE_DEFINITIONS } from '../../game/constants';
import type { BattlefieldStructure, PhaseScenario } from '../../game/mapTypes';
import type {
  BattleViewState,
  Faction,
  FortificationViewState,
  Point,
} from '../../game/types';
import {
  drawGroundShadow,
  drawIsoBox,
  FACTION_COLORS,
  WORLD_COLORS,
} from './paint';
import { project, projectAngle } from './projection';

export class StructureRenderer {
  constructor(private readonly context: CanvasRenderingContext2D) {}

  public renderScenery(scenario: PhaseScenario, elapsed: number): void {
    const props = scenario.activeStructures
      .map((structure) => ({ structure, y: project(structure.position).y }))
      .sort((a, b) => a.y - b.y);
    for (const prop of props) this.drawStructure(prop.structure, elapsed);

    const crates = CURRENT_MAP.landmarks.filter((landmark) => landmark.kind === 'supply-crate');
    for (const crate of crates) this.drawCrate(project(crate.position), crate.size * 0.72, crate.rotation ?? 0);

    // The frozen MAP-01 scenario carries its complete camp and fortress dressing.
  }

  public renderObjective(state: Readonly<BattleViewState>): void {
    const ctx = this.context;
    const objective = state.objective;
    const colors = FACTION_COLORS[objective.owner];
    const base = project(objective.position);
    const pulse = 1 + Math.sin(state.elapsed * 2.1) * 0.025;
    drawGroundShadow(ctx, base, 50, 17, 1);
    ctx.save(); ctx.translate(base.x, base.y); ctx.scale(pulse, pulse);

    // Two-stage occupation platform.
    ctx.fillStyle = '#686f70';
    ctx.beginPath(); ctx.ellipse(0, 6, 48, 19, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#b9b39c';
    ctx.beginPath(); ctx.ellipse(0, -2, 48, 19, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#eee0b6'; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = '#7f8278';
    ctx.beginPath(); ctx.ellipse(0, -7, 32, 12, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#d3c8a5';
    ctx.beginPath(); ctx.ellipse(0, -12, 32, 12, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = colors.light; ctx.lineWidth = 2.5; ctx.stroke();

    for (let index = 0; index < 10; index += 1) {
      const angle = index * Math.PI / 5;
      ctx.fillStyle = index % 2 ? '#8c8f83' : '#c7bea0';
      ctx.beginPath(); ctx.ellipse(Math.cos(angle) * 42, -2 + Math.sin(angle) * 15, 5, 3, angle, 0, Math.PI * 2); ctx.fill();
    }

    // Pole with a cap and a subtly animated cloth polygon.
    ctx.strokeStyle = '#f1e7c5'; ctx.lineWidth = 7; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-4, -11); ctx.lineTo(-4, -88); ctx.stroke();
    ctx.strokeStyle = '#8f7449'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-6, -12); ctx.lineTo(-6, -86); ctx.stroke();
    const wave = Math.sin(state.elapsed * 2.4) * 4;
    ctx.fillStyle = colors.base; ctx.strokeStyle = colors.light; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -84);
    ctx.bezierCurveTo(17, -88 + wave, 30, -75 - wave, 48, -77 + wave * 0.4);
    ctx.lineTo(39, -56); ctx.bezierCurveTo(25, -64 + wave, 14, -59 - wave, 0, -64); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.20)';
    ctx.beginPath(); ctx.moveTo(4, -79); ctx.bezierCurveTo(18, -82 + wave, 30, -71 - wave, 42, -73); ctx.lineTo(38, -66);
    ctx.bezierCurveTo(25, -72 + wave, 15, -67 - wave, 4, -70); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff3c2'; ctx.font = '900 16px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(objective.owner === 'player' ? '盾' : '刃', 22, -65);
    ctx.fillStyle = WORLD_COLORS.gold; ctx.beginPath(); ctx.arc(-4, -92, 6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    this.drawHealthBar(base.x - 52, base.y + 30, 104, objective.hp / objective.maxHp, objective.label);
  }

  public renderStrongpoints(state: Readonly<BattleViewState>): void {
    const ctx = this.context;
    for (const point of state.strongpoints) {
      const base = project(point.position);
      const color = point.status === 'contested' ? '#f1c85a' : point.owner ? FACTION_COLORS[point.owner].light : '#d9d1b5';
      ctx.save(); ctx.translate(base.x, base.y);
      ctx.fillStyle = point.status === 'contested' ? 'rgba(241,200,90,0.18)' : point.owner === 'player' ? 'rgba(73,162,228,0.16)' : point.owner === 'enemy' ? 'rgba(221,87,67,0.15)' : 'rgba(224,214,184,0.12)';
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.setLineDash(point.status === 'contested' ? [7, 6] : []);
      ctx.beginPath(); ctx.ellipse(0, 3, point.radius * 0.78, point.radius * 0.32, -0.03, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
      for (let i = 0; i < 9; i += 1) { const angle = i * 0.71; ctx.fillStyle = i % 2 ? '#8a7150' : '#b39768'; ctx.beginPath(); ctx.ellipse(Math.cos(angle) * point.radius * 0.68, Math.sin(angle) * point.radius * 0.25 + 4, 4, 2.5, angle, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = 'rgba(27,39,37,0.82)'; ctx.beginPath(); ctx.roundRect(-58, -50, 116, 35, 9); ctx.fill();
      ctx.fillStyle = '#fff6db'; ctx.font = '900 15px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(`${point.id} · ${point.label}`, 0, -35);
      ctx.fillStyle = color; ctx.font = '800 9px sans-serif'; ctx.fillText(point.status === 'contested' ? `争夺中 ${Math.round(point.captureProgress / point.captureSeconds * 100)}%` : point.owner ? `${point.owner === 'player' ? '我方' : '敌方'}控制` : '中立', 0, -22);
      ctx.restore();
    }
  }

  public renderFortressSystems(state: Readonly<BattleViewState>): void {
    const ctx = this.context;
    for (const segment of state.wallSegments.filter((item) => item.destroyed)) {
      const definition = CURRENT_MAP.wallSegments.find((item) => item.id === segment.id); if (!definition) continue;
      const center = project({ x: (definition.from.x + definition.to.x) / 2, y: (definition.from.y + definition.to.y) / 2 });
      ctx.save(); ctx.translate(center.x, center.y);
      ctx.fillStyle = 'rgba(66,61,54,0.84)'; ctx.beginPath(); ctx.ellipse(0, 4, 42, 13, 0, 0, Math.PI * 2); ctx.fill();
      for (let i = 0; i < 10; i += 1) { ctx.fillStyle = i % 2 ? '#958d7e' : '#c2b79c'; ctx.beginPath(); ctx.ellipse(-34 + i * 7, -2 - (i % 3) * 3, 7, 4, i * 0.3, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#ffd083'; ctx.font = '900 10px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('城墙破口 · 已通行', 0, 26); ctx.restore();
    }
    const gate = state.gate; const base = project(gate.position);
    ctx.save(); ctx.translate(base.x, base.y);
    const openRatio = gate.status === 'open' || gate.status === 'destroyed' ? 1 : ['opening', 'closing'].includes(gate.status) ? gate.transitionProgress : 0;
    if (gate.status !== 'destroyed') {
      ctx.fillStyle = '#402c21'; ctx.strokeStyle = '#e3b86f'; ctx.lineWidth = 3;
      const leaf = 45 * (1 - openRatio); ctx.fillRect(-leaf, -44, leaf, 47); ctx.fillRect(0, -44, leaf, 47);
      for (let x = -leaf + 8; x < leaf; x += 12) { ctx.fillStyle = '#8b5b34'; ctx.fillRect(x, -42, 7, 42); }
    } else {
      ctx.fillStyle = 'rgba(45,39,34,0.7)'; ctx.beginPath(); ctx.ellipse(0, 3, 50, 12, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(25,34,33,0.86)'; ctx.beginPath(); ctx.roundRect(-56, 13, 112, 22, 7); ctx.fill();
    ctx.fillStyle = gate.status === 'destroyed' ? '#ff9d7a' : '#fff0c8'; ctx.font = '900 10px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(`主城门 · ${gate.status.toUpperCase()}`, 0, 28); ctx.restore();
    this.drawHealthBar(base.x - 50, base.y - 63, 100, gate.hp / gate.maxHp);
  }

  public renderSiegeAndWeapons(state: Readonly<BattleViewState>): void {
    const ctx = this.context;
    for (const weapon of state.siegeWeapons.filter((item) => item.status !== 'destroyed')) {
      const base = project(weapon.position); const colors = FACTION_COLORS[weapon.faction]; ctx.save(); ctx.translate(base.x, base.y);
      drawGroundShadow(ctx, { x: 0, y: 0 }, 28, 9, 0.9);
      if (weapon.type === 'ram') {
        ctx.fillStyle = '#6e4328'; ctx.fillRect(-28, -18, 56, 16); ctx.fillStyle = '#c59658'; ctx.beginPath(); ctx.moveTo(-30, -18); ctx.lineTo(0, -40); ctx.lineTo(30, -18); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = '#e5c17d'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(-25, -10); ctx.lineTo(34, -10); ctx.stroke(); ctx.fillStyle = '#626b69'; ctx.beginPath(); ctx.moveTo(34, -16); ctx.lineTo(45, -10); ctx.lineTo(34, -4); ctx.closePath(); ctx.fill();
        for (const x of [-18, 18]) { ctx.fillStyle = '#42342b'; ctx.beginPath(); ctx.arc(x, 2, 7, 0, Math.PI * 2); ctx.fill(); }
      } else {
        ctx.strokeStyle = '#b87b45'; ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(-14, 4); ctx.lineTo(6, -45); ctx.stroke();
        for (let y = -4; y > -40; y -= 8) { ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-11 + y * -0.25, y); ctx.lineTo(7 + y * -0.25, y); ctx.stroke(); }
        if (weapon.status === 'building') { ctx.fillStyle = '#ffe08b'; ctx.font = '900 9px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(`架设 ${Math.round(weapon.buildProgress / SIEGE_DEFINITIONS.ladder.buildSeconds * 100)}%`, 0, 18); }
      }
      ctx.fillStyle = colors.base; ctx.fillRect(-17, -4, 34, 4); ctx.restore();
      this.drawHealthBar(base.x - 32, base.y - 55, 64, weapon.hp / weapon.maxHp, SIEGE_DEFINITIONS[weapon.type].label);
    }
    for (const weapon of state.defenseWeapons) {
      const base = project(weapon.position, weapon.layer === 'wall' ? 24 : 0); const colors = FACTION_COLORS[weapon.faction]; ctx.save(); ctx.translate(base.x, base.y);
      drawGroundShadow(ctx, { x: 0, y: 0 }, 22, 7, 0.7); ctx.strokeStyle = '#5a3e2a'; ctx.lineWidth = 5;
      if (weapon.type === 'rockfall') {
        for (let i = 0; i < Math.min(weapon.charges, 4); i += 1) { ctx.fillStyle = '#948b79'; ctx.beginPath(); ctx.arc(-12 + i * 8, -8 - (i % 2) * 4, 6, 0, Math.PI * 2); ctx.fill(); }
      } else {
        ctx.beginPath(); ctx.moveTo(-20, 2); ctx.lineTo(20, -18); ctx.stroke(); ctx.strokeStyle = colors.light; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(5, -12, 20, -2.4, 0.55); ctx.stroke();
        ctx.fillStyle = '#b7834c'; ctx.fillRect(-18, 0, 36, 7);
      }
      ctx.restore(); this.drawHealthBar(base.x - 30, base.y - 42, 60, weapon.hp / weapon.maxHp, weapon.label);
    }
  }

  public renderFortifications(state: Readonly<BattleViewState>): void {
    const ordered = [...state.fortifications].sort((a, b) => project(a.position).y - project(b.position).y);
    for (const fortification of ordered) this.drawFortification(fortification);
  }

  public renderPreview(state: Readonly<BattleViewState>): void {
    const preview = state.fortificationPreview;
    const type = state.pendingFortification;
    if (!preview || !type || (state.status !== 'preparation' && state.status !== 'running')) return;
    const ctx = this.context;
    const base = project(preview.position);
    const radius = FORTIFICATION_DEFINITIONS[type].radius * 0.8;
    ctx.save(); ctx.translate(base.x, base.y);
    ctx.fillStyle = preview.legal ? 'rgba(102, 239, 172, 0.25)' : 'rgba(255, 91, 83, 0.26)';
    ctx.strokeStyle = preview.legal ? '#d0ffd9' : '#ffd0c9'; ctx.lineWidth = 3; ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.ellipse(0, 2, radius + 12, (radius + 12) * 0.42, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  private drawStructure(structure: BattlefieldStructure, elapsed: number): void {
    const ctx = this.context;
    const base = project(structure.position);
    const angle = projectAngle(structure.rotation ?? 0);
    const s = structure.size;
    const faction = structure.faction ?? 'player';
    const colors = FACTION_COLORS[faction];
    ctx.save(); ctx.translate(base.x, base.y); ctx.rotate(angle);

    if (structure.kind === 'command-tent' || structure.kind === 'field-tent') {
      drawGroundShadow(ctx, { x: 0, y: 0 }, s * 0.65, s * 0.22, 1);
      ctx.fillStyle = '#a76b3f';
      ctx.beginPath(); ctx.moveTo(-s * 0.62, 2); ctx.lineTo(0, -s * 0.72); ctx.lineTo(s * 0.62, 2); ctx.lineTo(s * 0.48, s * 0.23); ctx.lineTo(-s * 0.48, s * 0.23); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#f1d39a';
      ctx.beginPath(); ctx.moveTo(-s * 0.62, 2); ctx.lineTo(0, -s * 0.72); ctx.lineTo(0, s * 0.23); ctx.lineTo(-s * 0.48, s * 0.23); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#d5a268';
      ctx.beginPath(); ctx.moveTo(0, -s * 0.72); ctx.lineTo(s * 0.62, 2); ctx.lineTo(s * 0.48, s * 0.23); ctx.lineTo(0, s * 0.23); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#4e3428';
      ctx.beginPath(); ctx.moveTo(-s * 0.18, s * 0.22); ctx.lineTo(0, -s * 0.12); ctx.lineTo(s * 0.18, s * 0.22); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#fff0bd'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, -s * 0.72); ctx.lineTo(0, s * 0.22); ctx.stroke();
      ctx.strokeStyle = '#795035'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(-s * 0.62, 2); ctx.lineTo(-s * 0.82, s * 0.31); ctx.moveTo(s * 0.62, 2); ctx.lineTo(s * 0.82, s * 0.31); ctx.stroke();
      ctx.fillStyle = colors.base; ctx.beginPath(); ctx.moveTo(1, -s * 0.74); ctx.lineTo(s * 0.32, -s * 0.58); ctx.lineTo(1, -s * 0.42); ctx.closePath(); ctx.fill();
    } else if (structure.kind === 'supply-stack') {
      this.drawCrate({ x: -s * 0.25, y: 0 }, s * 0.52, -0.08);
      this.drawCrate({ x: s * 0.25, y: 3 }, s * 0.48, 0.08);
      this.drawBarrel({ x: 2, y: -s * 0.14 }, s * 0.34);
    } else if (structure.kind === 'muster-standard') {
      this.drawMiniFlag({ x: 0, y: 0 }, faction, s, elapsed);
    } else if (structure.kind === 'brazier') {
      this.drawBrazier({ x: 0, y: 0 }, s, elapsed);
    } else if (structure.kind === 'siege-rack') {
      this.drawWeaponRack({ x: 0, y: 0 }, s);
      ctx.fillStyle = colors.base; ctx.fillRect(-s * 0.4, -7, s * 0.8, 5);
    } else if (structure.kind === 'stone-wall') {
      drawGroundShadow(ctx, { x: 0, y: 0 }, s * 0.55, 13, 0.9);
      const blocks = Math.max(6, Math.round(s / 30));
      for (let row = 0; row < 2; row += 1) for (let index = 0; index < blocks; index += 1) {
        const width = s / blocks + 2; const x = -s / 2 + width * (index + 0.5) + (row ? width * 0.25 : 0);
        ctx.save(); ctx.translate(x, -row * 15); drawIsoBox(ctx, width, 14, 18, { top: '#d5c9aa', left: '#9d9a8c', right: '#676e6d', line: '#eee0b8' }); ctx.restore();
      }
      for (let x = -s / 2 + 8; x < s / 2; x += 26) { ctx.fillStyle = '#d9cdaa'; ctx.fillRect(x, -42, 14, 11); }
    } else if (structure.kind === 'wall-tower' || structure.kind === 'stair-tower') {
      drawGroundShadow(ctx, { x: 0, y: 0 }, s * 0.62, 14, 1);
      drawIsoBox(ctx, s, s * 0.62, s * 0.82, { top: '#d8ccb0', left: '#98968b', right: '#626b6b', line: '#f1e4bd' });
      ctx.fillStyle = colors.base; ctx.beginPath(); ctx.moveTo(-s * 0.42, -s * 0.83); ctx.lineTo(0, -s * 1.17); ctx.lineTo(s * 0.42, -s * 0.83); ctx.lineTo(0, -s * 0.65); ctx.closePath(); ctx.fill();
      if (structure.kind === 'stair-tower') { ctx.strokeStyle = '#ead7ab'; ctx.lineWidth = 4; for (let y = -10; y > -s * 0.65; y -= 9) { ctx.beginPath(); ctx.moveTo(-s * 0.3, y); ctx.lineTo(s * 0.22, y - 3); ctx.stroke(); } }
    } else if (structure.kind === 'gatehouse' || structure.kind === 'keep') {
      drawGroundShadow(ctx, { x: 0, y: 0 }, s * 0.7, 18, 1);
      drawIsoBox(ctx, s, s * 0.58, s * (structure.kind === 'keep' ? 0.95 : 0.72), { top: '#dbcfb1', left: '#9c998d', right: '#626a69', line: '#f3e5be' });
      ctx.fillStyle = '#29312f'; ctx.beginPath(); ctx.roundRect(-s * 0.18, -s * 0.58, s * 0.36, s * 0.52, 8); ctx.fill();
      for (let x = -s * 0.42; x <= s * 0.42; x += s * 0.21) { ctx.fillStyle = '#e0d2b3'; ctx.fillRect(x - 6, -s * 0.9, 12, 17); }
      ctx.fillStyle = colors.base; ctx.beginPath(); ctx.moveTo(0, -s); ctx.lineTo(s * 0.26, -s * 0.86); ctx.lineTo(0, -s * 0.72); ctx.closePath(); ctx.fill();
    } else if (structure.kind === 'bridge') {
      drawGroundShadow(ctx, { x: 0, y: 0 }, s * 0.55, 8, 0.7);
      for (let x = -s / 2; x < s / 2; x += 12) { ctx.fillStyle = x % 24 === 0 ? '#c18b51' : '#a87140'; ctx.fillRect(x, -9, 10, 18); }
      ctx.strokeStyle = '#60452f'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(-s / 2, -11); ctx.lineTo(s / 2, -11); ctx.moveTo(-s / 2, 11); ctx.lineTo(s / 2, 11); ctx.stroke();
    } else if (structure.kind === 'palisade') {
      this.drawPalisade(s, colors);
    } else if (structure.kind === 'watchtower') {
      this.drawWatchtower(s, colors);
    } else if (structure.kind === 'cheval-de-frise') {
      this.drawCheval(s, colors);
    } else if (structure.kind === 'entry-beacon') {
      this.drawBeacon(s, colors, elapsed);
    } else if (structure.kind === 'core-dais') {
      // The objective renderer supplies the actual flag; this is its raised apron.
      ctx.fillStyle = '#6c7472'; ctx.beginPath(); ctx.ellipse(0, 7, s * 0.85, s * 0.33, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#c9c09f'; ctx.beginPath(); ctx.ellipse(0, 0, s * 0.85, s * 0.33, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = colors.light; ctx.lineWidth = 2.5; ctx.stroke();
    }
    ctx.restore();
  }

  private drawFortification(fortification: FortificationViewState): void {
    const ctx = this.context;
    const definition = FORTIFICATION_DEFINITIONS[fortification.type];
    const base = project(fortification.position);
    const colors = fortification.visibility === 'known'
      ? { base: '#858b85', light: '#c5c9bd', dark: '#59615e' }
      : FACTION_COLORS[fortification.faction];
    ctx.save(); ctx.globalAlpha = fortification.visibility === 'known' ? 0.58 : 1;
    ctx.translate(base.x, base.y); ctx.rotate(projectAngle(fortification.rotation));
    drawGroundShadow(ctx, { x: 0, y: 0 }, definition.radius * 1.0, definition.radius * 0.34, 1);

    if (fortification.type === 'cover') {
      // Sandbag base plus three raised shield boards.
      for (let index = -2; index <= 2; index += 1) {
        ctx.fillStyle = index % 2 ? '#c4aa72' : '#d3bd83';
        ctx.beginPath(); ctx.ellipse(index * 12, 7 + Math.abs(index) * 1.5, 9, 5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#806844'; ctx.lineWidth = 1; ctx.stroke();
      }
      for (let index = -1; index <= 1; index += 1) {
        ctx.save(); ctx.translate(index * 19, 0);
        drawIsoBox(ctx, 18, 9, 24, { top: colors.light, left: colors.base, right: colors.dark, line: colors.light });
        ctx.strokeStyle = WORLD_COLORS.woodDark; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0, 5); ctx.lineTo(0, -22); ctx.stroke();
        ctx.restore();
      }
    } else if (fortification.type === 'stakes') {
      this.drawCheval(66, colors);
    } else {
      for (let index = -2; index <= 2; index += 1) {
        ctx.save(); ctx.translate(index * 13, 5 - Math.abs(index) * 2);
        drawIsoBox(ctx, 17, 11, 12 + (index % 2 === 0 ? 4 : 0), {
          top: '#d0c29f', left: '#98978a', right: '#686f70', line: '#ede0b8',
        });
        ctx.restore();
      }
      ctx.fillStyle = WORLD_COLORS.woodMid; ctx.fillRect(-35, -16, 70, 9);
      ctx.fillStyle = WORLD_COLORS.woodLight; ctx.fillRect(-35, -16, 70, 3);
      ctx.strokeStyle = WORLD_COLORS.woodDark; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(-28, 5); ctx.lineTo(-20, -20); ctx.moveTo(28, 5); ctx.lineTo(20, -20); ctx.stroke();
    }
    ctx.restore();

    if (fortification.hp !== null) {
      this.drawHealthBar(base.x - 35, base.y - definition.radius * 0.8 - 28, 70, fortification.hp / fortification.maxHp, definition.shortLabel);
    }
  }

  private drawCrate(position: Point, size: number, rotation: number): void {
    const ctx = this.context;
    drawGroundShadow(ctx, position, size * 0.65, size * 0.25, 0.75);
    ctx.save(); ctx.translate(position.x, position.y); ctx.rotate(rotation);
    drawIsoBox(ctx, size, size * 0.72, size * 0.72, {
      top: '#e1a45f', left: '#a86838', right: '#754126', line: '#f2c078',
    });
    ctx.strokeStyle = '#6e3d24'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(-size * 0.38, -size * 0.52); ctx.lineTo(size * 0.38, -size * 0.12); ctx.stroke();
    ctx.restore();
  }

  private drawBarrel(position: Point, size: number): void {
    const ctx = this.context;
    drawGroundShadow(ctx, position, size * 0.7, size * 0.25, 0.7);
    ctx.save(); ctx.translate(position.x, position.y);
    ctx.fillStyle = '#8b542e'; ctx.fillRect(-size * 0.48, -size, size * 0.96, size);
    ctx.fillStyle = '#c18143'; ctx.beginPath(); ctx.ellipse(0, -size, size * 0.48, size * 0.23, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#e5b36e'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(0, -size, size * 0.48, size * 0.23, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#50423b'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-size * 0.48, -size * 0.72); ctx.lineTo(size * 0.48, -size * 0.72);
    ctx.moveTo(-size * 0.48, -size * 0.25); ctx.lineTo(size * 0.48, -size * 0.25); ctx.stroke();
    ctx.restore();
  }

  private drawWeaponRack(position: Point, size: number): void {
    const ctx = this.context;
    drawGroundShadow(ctx, position, size * 0.6, 7, 0.7);
    ctx.save(); ctx.translate(position.x, position.y);
    ctx.strokeStyle = WORLD_COLORS.woodDark; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(-size * 0.45, 2); ctx.lineTo(-size * 0.35, -size * 0.6); ctx.moveTo(size * 0.45, 2); ctx.lineTo(size * 0.35, -size * 0.6); ctx.moveTo(-size * 0.38, -size * 0.36); ctx.lineTo(size * 0.38, -size * 0.36); ctx.stroke();
    ctx.strokeStyle = '#e6e5d5'; ctx.lineWidth = 2.5;
    for (let index = -1; index <= 1; index += 1) {
      ctx.beginPath(); ctx.moveTo(index * 10 - 5, -size * 0.73); ctx.lineTo(index * 10 + 5, 2); ctx.stroke();
      ctx.fillStyle = '#d9b95b'; ctx.beginPath(); ctx.moveTo(index * 10 - 8, -size * 0.68); ctx.lineTo(index * 10 - 3, -size * 0.84); ctx.lineTo(index * 10 + 1, -size * 0.66); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  private drawMiniFlag(position: Point, faction: Faction, size: number, elapsed: number): void {
    const ctx = this.context;
    const colors = FACTION_COLORS[faction];
    drawGroundShadow(ctx, position, 16, 6, 0.7);
    ctx.strokeStyle = '#efe3bc'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(position.x, position.y); ctx.lineTo(position.x, position.y - size); ctx.stroke();
    const wave = Math.sin(elapsed * 2.2 + position.x) * 2;
    ctx.fillStyle = colors.base; ctx.strokeStyle = colors.light; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(position.x + 2, position.y - size + 2);
    ctx.quadraticCurveTo(position.x + size * 0.34, position.y - size + wave, position.x + size * 0.66, position.y - size * 0.68);
    ctx.lineTo(position.x + 2, position.y - size * 0.5); ctx.closePath(); ctx.fill(); ctx.stroke();
  }

  private drawBrazier(position: Point, size: number, elapsed: number): void {
    const ctx = this.context;
    drawGroundShadow(ctx, position, size * 0.62, size * 0.23, 0.8);
    ctx.save(); ctx.translate(position.x, position.y);
    ctx.strokeStyle = '#59433a'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(-size * 0.28, 4); ctx.lineTo(-size * 0.16, -size * 0.18);
    ctx.moveTo(size * 0.28, 4); ctx.lineTo(size * 0.16, -size * 0.18); ctx.stroke();
    ctx.fillStyle = '#52443d'; ctx.beginPath(); ctx.ellipse(0, -size * 0.18, size * 0.58, size * 0.24, 0, 0, Math.PI * 2); ctx.fill();
    const flicker = 0.82 + Math.sin(elapsed * 7 + position.x) * 0.13;
    const fire = ctx.createRadialGradient(0, -size * 0.55, 1, 0, -size * 0.48, size * 1.1);
    fire.addColorStop(0, 'rgba(255, 252, 184, 0.92)'); fire.addColorStop(0.32, 'rgba(255, 176, 54, 0.58)'); fire.addColorStop(1, 'rgba(255, 111, 38, 0)');
    ctx.fillStyle = fire; ctx.beginPath(); ctx.arc(0, -size * 0.45, size * 1.1, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffb83e'; ctx.beginPath(); ctx.moveTo(-5, -size * 0.2); ctx.quadraticCurveTo(-2, -size * 1.25 * flicker, 3, -size * 0.66);
    ctx.quadraticCurveTo(10, -size * 0.24, 0, -size * 0.12); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  private drawPalisade(size: number, colors: { base: string; light: string; dark: string }): void {
    const ctx = this.context;
    drawGroundShadow(ctx, { x: 0, y: 0 }, size * 0.55, 10, 0.9);
    const posts = Math.max(5, Math.round(size / 14));
    for (let index = 0; index < posts; index += 1) {
      const x = -size / 2 + (index / (posts - 1)) * size;
      ctx.fillStyle = index % 2 ? WORLD_COLORS.woodMid : WORLD_COLORS.woodLight;
      ctx.beginPath(); ctx.moveTo(x - 5, 5); ctx.lineTo(x - 5, -18); ctx.lineTo(x, -28); ctx.lineTo(x + 5, -18); ctx.lineTo(x + 5, 5); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255, 232, 175, 0.28)'; ctx.fillRect(x - 4, -17, 2, 17);
    }
    ctx.fillStyle = WORLD_COLORS.woodDark; ctx.fillRect(-size / 2, -10, size, 7);
    ctx.fillStyle = colors.base; ctx.fillRect(-size * 0.11, -16, size * 0.22, 5);
  }

  private drawWatchtower(size: number, colors: { base: string; light: string; dark: string }): void {
    const ctx = this.context;
    drawGroundShadow(ctx, { x: 0, y: 0 }, size * 0.58, 12, 1);
    ctx.strokeStyle = WORLD_COLORS.woodDark; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(-size * 0.32, 8); ctx.lineTo(-size * 0.2, -size * 0.9);
    ctx.moveTo(size * 0.32, 8); ctx.lineTo(size * 0.2, -size * 0.9);
    ctx.moveTo(-size * 0.3, -size * 0.2); ctx.lineTo(size * 0.28, -size * 0.55); ctx.stroke();
    drawIsoBox(ctx, size, size * 0.48, size * 0.18, {
      top: WORLD_COLORS.woodLight, left: WORLD_COLORS.woodMid, right: WORLD_COLORS.woodDark, line: '#efc27b',
    });
    ctx.fillStyle = colors.dark;
    ctx.beginPath(); ctx.moveTo(-size * 0.6, -size * 0.88); ctx.lineTo(0, -size * 1.28); ctx.lineTo(size * 0.6, -size * 0.88); ctx.lineTo(0, -size * 0.7); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = colors.light; ctx.lineWidth = 2; ctx.stroke();
  }

  private drawCheval(size: number, colors: { base: string; light: string; dark: string }): void {
    const ctx = this.context;
    drawGroundShadow(ctx, { x: 0, y: 0 }, size * 0.58, 9, 0.8);
    ctx.strokeStyle = WORLD_COLORS.woodDark; ctx.lineWidth = 7; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-size / 2, 0); ctx.lineTo(size / 2, 0); ctx.stroke();
    for (let x = -size / 2 + 8; x <= size / 2; x += 17) {
      ctx.strokeStyle = x % 2 ? WORLD_COLORS.woodMid : WORLD_COLORS.woodLight; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(x - 9, 14); ctx.lineTo(x + 9, -22); ctx.moveTo(x - 9, -19); ctx.lineTo(x + 9, 14); ctx.stroke();
      ctx.strokeStyle = colors.light; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x + 8, -20); ctx.lineTo(x + 11, -25); ctx.stroke();
    }
  }

  private drawBeacon(size: number, colors: { base: string; light: string; dark: string }, elapsed: number): void {
    const ctx = this.context;
    drawGroundShadow(ctx, { x: 0, y: 0 }, size * 0.5, 8, 0.8);
    drawIsoBox(ctx, size * 0.55, size * 0.4, size * 0.76, { top: '#c8bea0', left: '#8d8c80', right: '#676e6d', line: '#e9ddb9' });
    const flicker = 0.84 + Math.sin(elapsed * 6.5 + size) * 0.12;
    const glow = ctx.createRadialGradient(0, -size, 2, 0, -size, size * 0.78);
    glow.addColorStop(0, colors.light); glow.addColorStop(0.3, colors.base); glow.addColorStop(1, 'rgba(255,100,52,0)');
    ctx.globalAlpha = flicker; ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0, -size, size * 0.8, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
  }

  private drawHealthBar(x: number, y: number, width: number, ratio: number, label?: string): void {
    const ctx = this.context;
    if (label) {
      ctx.fillStyle = 'rgba(35, 43, 41, 0.84)'; ctx.font = '800 11px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(label, x + width / 2, y + 24);
    }
    ctx.fillStyle = 'rgba(30, 39, 38, 0.85)'; ctx.beginPath(); ctx.roundRect(x, y, width, 8, 4); ctx.fill();
    ctx.fillStyle = ratio > 0.55 ? '#75e391' : ratio > 0.25 ? '#f2c958' : '#f06d62';
    ctx.beginPath(); ctx.roundRect(x + 2, y + 2, Math.max(0, (width - 4) * ratio), 4, 2); ctx.fill();
  }
}
