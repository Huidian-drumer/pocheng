import { CURRENT_MAP, CURRENT_SCENARIOS, WORLD_HEIGHT, WORLD_WIDTH } from '../../game/constants';
import type { CameraState } from '../../camera/CameraController';
import type { PhaseScenario } from '../../game/mapTypes';
import type { BattleViewState, SimulationEvent } from '../../game/types';
import { FogRenderer } from './FogRenderer';
import { FACTION_COLORS } from './paint';
import { applyCameraTransform, project } from './projection';
import { StructureRenderer } from './StructureRenderer';
import { TerrainRenderer } from './TerrainRenderer';
import { UnitRenderer } from './UnitRenderer';
import { VegetationRenderer } from './VegetationRenderer';

export class WorldRenderer {
  private readonly terrain: TerrainRenderer;
  private readonly vegetation: VegetationRenderer;
  private readonly structures: StructureRenderer;
  private readonly units: UnitRenderer;
  private readonly fog: FogRenderer;
  private activeEffects: SimulationEvent[] = [];

  constructor(private readonly context: CanvasRenderingContext2D) {
    this.terrain = new TerrainRenderer(context);
    this.vegetation = new VegetationRenderer(context);
    this.structures = new StructureRenderer(context);
    this.units = new UnitRenderer(context);
    this.fog = new FogRenderer(context);
  }

  public render(state: Readonly<BattleViewState>, events: SimulationEvent[], camera: Readonly<CameraState>): void {
    this.collectEffects(state, events);
    const scenario = CURRENT_SCENARIOS[state.phase];
    const ctx = this.context;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    ctx.fillStyle = '#547c73';
    ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    ctx.save();
    applyCameraTransform(ctx, camera);

    // 0-2: thick terrain board, embedded routes and low ground dressing.
    this.terrain.renderSurface(state, scenario);
    this.terrain.renderGroundFeatures(scenario);

    // 3: fully rebuilt 2.5D world models.
    this.terrain.renderCliffs();
    this.vegetation.render(state.elapsed);
    this.structures.renderScenery(scenario, state.elapsed);
    this.structures.renderStrongpoints(state);
    this.structures.renderFortressSystems(state);
    this.structures.renderObjective(state);

    // 4-6: real fortification models, toy-piece troops and combat feedback.
    this.structures.renderFortifications(state);
    this.structures.renderSiegeAndWeapons(state);
    this.units.renderUnits(state);
    this.units.renderEffects(state, this.activeEffects);

    // 7: commands and tactical cues in the same projected coordinate system.
    this.drawOrders(state);
    this.drawLabels();
    this.structures.renderPreview(state);
    this.units.renderLastKnown(state);
    this.drawObjectiveCue(state, scenario);

    // 8: light three-state fog with a 280ms visual transition.
    this.fog.render(state);

    // 9: screen-space atmosphere and map identification.
    this.drawEnvironment(state);
    ctx.restore();
    this.drawMapChrome(state, camera);
    if (state.status === 'ended') this.drawBattleEnd(state);
  }

  private collectEffects(state: Readonly<BattleViewState>, events: SimulationEvent[]): void {
    this.activeEffects.push(...events.filter((event) => event.sessionId === state.sessionId));
    this.activeEffects = this.activeEffects.filter((event) => {
      const lifetime = event.kind === 'death' || event.kind === 'fortification-destroyed'
        ? 0.75
        : event.kind === 'attack' || event.kind === 'fortification-hit' ? 0.42 : 0.34;
      return event.sessionId === state.sessionId && state.elapsed - event.at <= lifetime;
    });
  }

  private drawOrders(state: Readonly<BattleViewState>): void {
    const selected = state.units.find((unit) => unit.id === state.selectedUnitId);
    if (!selected?.destination || selected.navigationPath.length === 0 || state.elapsed - selected.orderIssuedAt > 2.2) return;
    const ctx = this.context;
    const start = project(selected.position);
    ctx.save(); ctx.strokeStyle = 'rgba(255, 230, 119, 0.94)'; ctx.lineWidth = 3; ctx.setLineDash([8, 8]);
    ctx.beginPath(); ctx.moveTo(start.x, start.y);
    for (const waypoint of selected.navigationPath) {
      const point = project(waypoint); ctx.lineTo(point.x, point.y);
    }
    ctx.stroke(); ctx.setLineDash([]);
    const target = project(selected.destination);
    ctx.beginPath(); ctx.ellipse(target.x, target.y, 13, 6, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  private drawLabels(): void {
    const ctx = this.context;
    ctx.save(); ctx.font = '900 11px sans-serif';
    for (const label of CURRENT_MAP.labels) {
      const point = project(label.position);
      ctx.textAlign = label.align ?? 'left';
      ctx.fillStyle = 'rgba(255, 250, 221, 0.76)';
      ctx.shadowColor = 'rgba(46, 64, 52, 0.62)'; ctx.shadowBlur = 3; ctx.shadowOffsetY = 1;
      ctx.fillText(label.text, point.x, point.y);
    }
    ctx.restore();
  }

  private drawObjectiveCue(state: Readonly<BattleViewState>, scenario: PhaseScenario): void {
    const ctx = this.context;
    const point = project(scenario.objective.position);
    ctx.save(); ctx.translate(point.x, point.y);
    ctx.strokeStyle = state.phase === 'attack' ? 'rgba(255, 198, 77, 0.92)' : 'rgba(132, 224, 255, 0.92)';
    ctx.lineWidth = 3; ctx.setLineDash([11, 9]);
    ctx.beginPath(); ctx.ellipse(0, 3, 60, 25, 0, -Math.PI * 0.9, Math.PI * 0.35); ctx.stroke();
    ctx.restore();
  }

  private drawEnvironment(state: Readonly<BattleViewState>): void {
    const ctx = this.context;
    ctx.save();
    for (let index = 0; index < 16; index += 1) {
      const x = (index * 167 + state.elapsed * (index % 2 ? 2.2 : -1.4) + 90) % WORLD_WIDTH;
      const y = 55 + ((index * 109) % 535);
      ctx.fillStyle = index % 3 === 0 ? 'rgba(255, 247, 202, 0.17)' : 'rgba(235, 248, 231, 0.10)';
      ctx.beginPath(); ctx.arc(x, y, 1 + index % 2, 0, Math.PI * 2); ctx.fill();
    }
    const vignette = ctx.createRadialGradient(WORLD_WIDTH / 2, WORLD_HEIGHT / 2, 300, WORLD_WIDTH / 2, WORLD_HEIGHT / 2, 760);
    vignette.addColorStop(0, 'rgba(38, 70, 57, 0)'); vignette.addColorStop(1, 'rgba(38, 66, 61, 0.14)');
    ctx.fillStyle = vignette; ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    ctx.restore();
  }

  private drawMapChrome(state: Readonly<BattleViewState>, camera: Readonly<CameraState>): void {
    const ctx = this.context;
    ctx.save();
    ctx.fillStyle = 'rgba(30, 49, 43, 0.84)'; ctx.strokeStyle = 'rgba(255, 239, 168, 0.48)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(20, 18, 204, 58, 10); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#eadb9e'; ctx.font = '900 10px sans-serif'; ctx.textAlign = 'left'; ctx.fillText(CURRENT_MAP.id, 34, 38);
    ctx.fillStyle = '#fff6d4'; ctx.font = '900 19px sans-serif'; ctx.fillText(CURRENT_MAP.name, 34, 62);

    const copy = state.phase === 'attack' ? '进攻沙盘 · 攻破山口要塞' : '防守沙盘 · 守住要塞核心';
    ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(30, 48, 43, 0.84)';
    ctx.beginPath(); ctx.roundRect(WORLD_WIDTH - 300, 18, 280, 40, 10); ctx.fill();
    ctx.fillStyle = state.phase === 'attack' ? '#ffd47d' : '#c4efff'; ctx.font = '900 12px sans-serif'; ctx.fillText(copy, WORLD_WIDTH - 34, 43);

    ctx.translate(WORLD_WIDTH - 46, 84); ctx.strokeStyle = 'rgba(255, 249, 219, 0.82)'; ctx.fillStyle = 'rgba(255, 249, 219, 0.82)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, 14); ctx.lineTo(0, -12); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -20); ctx.lineTo(-6, -8); ctx.lineTo(6, -8); ctx.closePath(); ctx.fill();
    ctx.font = '900 10px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('N', 0, 30);
    ctx.fillStyle = 'rgba(255,249,219,0.72)'; ctx.fillText(`${Math.round(camera.zoom * 100)}%`, 0, 46);
    ctx.restore();
  }

  private drawBattleEnd(state: Readonly<BattleViewState>): void {
    const ctx = this.context;
    ctx.save(); ctx.fillStyle = 'rgba(30, 45, 42, 0.70)'; ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    const winner = state.winner ?? 'enemy';
    ctx.textAlign = 'center'; ctx.fillStyle = FACTION_COLORS[winner].light; ctx.font = '900 46px sans-serif';
    ctx.fillText(winner === 'player' ? '守备完成' : '要塞核心失守', WORLD_WIDTH / 2, WORLD_HEIGHT / 2 - 16);
    ctx.fillStyle = '#f5f2df'; ctx.font = '18px sans-serif'; ctx.fillText('本次攻防测试结束 · 可重新开始', WORLD_WIDTH / 2, WORLD_HEIGHT / 2 + 28);
    ctx.restore();
  }
}
