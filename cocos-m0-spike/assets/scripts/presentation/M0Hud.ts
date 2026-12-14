import type { BattleViewState, FogState } from '../core/types';
import type { FogCounts } from './VisibilityPresenter';

/** Web-only diagnostic overlay. It reads presentation data and never owns gameplay state. */
export class M0Hud {
  private readonly root: HTMLDivElement | null;
  private readonly status: HTMLPreElement | null;
  private readonly badge: HTMLDivElement | null;
  private frameSamples = 0;
  private frameSeconds = 0;
  private fps = 0;

  constructor() {
    if (typeof document === 'undefined') {
      this.root = null;
      this.status = null;
      this.badge = null;
      return;
    }
    this.root = document.createElement('div');
    this.root.id = 'm0-diagnostic-hud';
    Object.assign(this.root.style, {
      position: 'fixed', inset: '82px auto auto 18px', zIndex: '20', pointerEvents: 'none',
      color: '#edf4ef', fontFamily: 'system-ui, sans-serif', textShadow: '0 1px 2px #000',
    });
    this.badge = document.createElement('div');
    Object.assign(this.badge.style, { fontSize: '20px', fontWeight: '700', marginBottom: '8px' });
    this.status = document.createElement('pre');
    Object.assign(this.status.style, {
      margin: '0', padding: '10px 12px', borderRadius: '8px', fontSize: '13px', lineHeight: '1.4',
      background: 'rgba(10, 20, 29, .82)', whiteSpace: 'pre-wrap',
    });
    this.root.append(this.badge, this.status);
    document.body.append(this.root);
  }

  public update(dt: number, battle: Readonly<BattleViewState>, fog: FogCounts, fixedTicks: number, zoom: number, focusState: FogState | null): void {
    this.frameSamples += 1;
    this.frameSeconds += dt;
    if (this.frameSeconds >= 0.5) {
      this.fps = Math.round(this.frameSamples / this.frameSeconds);
      this.frameSamples = 0;
      this.frameSeconds = 0;
    }
    if (!this.status || !this.badge) return;
    const unit = battle.units.find((item) => item.faction === 'player');
    const movement = !unit ? '等待部署' : unit.destination ? '沿 Simulation 路径移动' : unit.position.y < 500 ? '已到达目标' : '已部署 / 已选中';
    this.badge.textContent = `M0 COCOS 3D 技术尖峰 · ${movement}`;
    this.status.textContent = [
      `Simulation：固定 50ms · Tick ${fixedTicks} · ${this.fps} FPS`,
      `单位：${unit ? `${unit.id}  (${unit.position.x.toFixed(1)}, ${unit.position.y.toFixed(1)})` : '尚未创建'}`,
      `军令：${battle.resources.player.command.toFixed(1)} / ${battle.resources.player.maxCommand}`,
      `Visibility：可见 ${fog.visible} · 已探索 ${fog.explored} · 未探索 ${fog.unexplored}`,
      `Camera：缩放 ${zoom.toFixed(1)}${focusState ? ` · 聚焦 ${focusState.toUpperCase()}` : ''}`,
      'D 部署 · S 选中 · M 移动 · B 横移 · 右键/方向键平移 · 滚轮缩放',
      'F 聚焦 · H 回主场 · 1/2/3 雾状态 · P 截图',
    ].join('\n');
  }

  public destroy(): void {
    this.root?.remove();
  }
}
