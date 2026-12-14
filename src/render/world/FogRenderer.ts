import { WORLD_HEIGHT, WORLD_WIDTH } from '../../game/constants';
import type { BattleViewState, FogState, Point } from '../../game/types';
import { seeded } from './paint';
import { project } from './projection';

const FOG_FADE_SECONDS = 0.28;

export class FogRenderer {
  private readonly currentCanvas: HTMLCanvasElement;
  private readonly currentContext: CanvasRenderingContext2D;
  private readonly previousCanvas: HTMLCanvasElement;
  private readonly previousContext: CanvasRenderingContext2D;
  private cacheKey = '';
  private transitionStart = 0;

  constructor(private readonly context: CanvasRenderingContext2D) {
    this.currentCanvas = document.createElement('canvas');
    this.previousCanvas = document.createElement('canvas');
    this.currentCanvas.width = this.previousCanvas.width = WORLD_WIDTH;
    this.currentCanvas.height = this.previousCanvas.height = WORLD_HEIGHT;
    const current = this.currentCanvas.getContext('2d');
    const previous = this.previousCanvas.getContext('2d');
    if (!current || !previous) throw new Error('Fog Canvas 2D context is unavailable.');
    this.currentContext = current;
    this.previousContext = previous;
  }

  public render(state: Readonly<BattleViewState>): void {
    const visibility = state.visibility;
    const key = `${state.sessionId}:${visibility.cells.map((cell) => cell[0]).join('')}`;
    if (key !== this.cacheKey) {
      this.previousContext.clearRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
      this.previousContext.drawImage(this.currentCanvas, 0, 0);
      this.buildMask(visibility.cells, visibility.columns, visibility.rows, visibility.cellSize);
      this.cacheKey = key;
      this.transitionStart = state.elapsed;
    }

    const progress = Math.max(0, Math.min(1, (state.elapsed - this.transitionStart) / FOG_FADE_SECONDS));
    const ctx = this.context;
    ctx.save(); ctx.filter = 'blur(18px)';
    if (progress < 1) {
      ctx.globalAlpha = 1 - progress; ctx.drawImage(this.previousCanvas, 0, 0);
    }
    ctx.globalAlpha = progress; ctx.drawImage(this.currentCanvas, 0, 0);
    ctx.restore();

    // Very light cloud noise drifts across the board; information hiding remains
    // entirely owned by BattleViewState and the cached three-state mask.
    ctx.save(); ctx.globalAlpha = 0.055;
    const drift = (state.elapsed * 5.2) % (WORLD_WIDTH + 420) - 210;
    for (let index = 0; index < 5; index += 1) {
      const x = drift + index * 330;
      const y = 110 + index * 100;
      const cloud = ctx.createRadialGradient(x, y, 10, x, y, 145);
      cloud.addColorStop(0, 'rgba(234, 245, 240, 0.72)'); cloud.addColorStop(1, 'rgba(234,245,240,0)');
      ctx.fillStyle = cloud; ctx.beginPath(); ctx.ellipse(x, y, 190, 62, -0.1, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  private buildMask(cells: FogState[], columns: number, rows: number, cellSize: number): void {
    const ctx = this.currentContext;
    ctx.clearRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const fog = cells[row * columns + column];
        if (fog === 'visible') continue;
        const seed = row * columns + column;
        const jitter = (corner: number): Point => ({
          x: (seeded(seed, corner) - 0.5) * 8,
          y: (seeded(seed, corner + 11) - 0.5) * 8,
        });
        const corners = [
          { x: column * cellSize, y: row * cellSize },
          { x: (column + 1) * cellSize + 1, y: row * cellSize },
          { x: (column + 1) * cellSize + 1, y: (row + 1) * cellSize + 1 },
          { x: column * cellSize, y: (row + 1) * cellSize + 1 },
        ].map((corner, index) => {
          const variation = jitter(index);
          return project({ x: corner.x + variation.x, y: corner.y + variation.y });
        });
        ctx.fillStyle = fog === 'unexplored'
          ? 'rgba(108, 135, 145, 0.36)'
          : 'rgba(124, 141, 148, 0.13)';
        ctx.beginPath(); corners.forEach((corner, index) => {
          if (index === 0) ctx.moveTo(corner.x, corner.y);
          else ctx.lineTo(corner.x, corner.y);
        });
        ctx.closePath(); ctx.fill();
      }
    }
  }
}

