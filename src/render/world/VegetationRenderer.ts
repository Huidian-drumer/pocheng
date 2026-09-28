import { CURRENT_MAP } from '../../game/constants';
import type { MapLandmark } from '../../game/mapTypes';
import type { Point } from '../../game/types';
import { drawGroundShadow, hashString, seeded, traceFacetedBlob, WORLD_COLORS } from './paint';
import { project } from './projection';

const EXTRA_FOREST: Point[] = [
  { x: 70, y: 126 }, { x: 112, y: 112 }, { x: 200, y: 105 }, { x: 246, y: 158 },
  { x: 302, y: 102 }, { x: 348, y: 172 }, { x: 64, y: 242 }, { x: 112, y: 258 },
  { x: 230, y: 228 }, { x: 314, y: 264 }, { x: 72, y: 336 }, { x: 154, y: 340 },
  { x: 214, y: 372 }, { x: 92, y: 402 }, { x: 156, y: 438 }, { x: 222, y: 482 },
];

export class VegetationRenderer {
  constructor(private readonly context: CanvasRenderingContext2D) {}

  public render(elapsed: number): void {
    const treeLandmarks = CURRENT_MAP.landmarks.filter((landmark) => landmark.kind === 'tree');
    const trees = [
      ...treeLandmarks.map((tree) => ({ ...tree, y: project(tree.position).y })),
      ...EXTRA_FOREST.map((position, index) => ({
        id: `extra-tree-${index}`,
        kind: 'tree' as const,
        position,
        size: 18 + (index % 4) * 3,
        rotation: 0,
        y: project(position).y,
      })),
    ].sort((a, b) => a.y - b.y);
    for (const tree of trees) this.drawTree(tree, elapsed);

    for (const landmark of CURRENT_MAP.landmarks) {
      if (landmark.kind === 'rock') this.drawRockGroup(landmark);
      else if (landmark.kind === 'ruin-wall') this.drawRuinWall(landmark);
    }
  }

  private drawTree(tree: MapLandmark, elapsed: number): void {
    const ctx = this.context;
    const seed = hashString(tree.id);
    const variant = seed % 4;
    const heightClass = seed % 3 === 0 ? 1.22 : 0.96;
    const s = tree.size * (0.88 + seeded(seed, 1) * 0.28);
    const base = project(tree.position);
    const totalHeight = s * 2.15 * heightClass;
    const sway = Math.sin(elapsed * 0.75 + seed) * 1.1;

    drawGroundShadow(ctx, base, s * 1.0, s * 0.33, 1);
    ctx.save(); ctx.translate(base.x, base.y);

    // Short trunk with visible front and lit side.
    ctx.fillStyle = '#75472d';
    ctx.beginPath(); ctx.moveTo(-4, 1); ctx.lineTo(-3, -totalHeight * 0.44); ctx.lineTo(3, -totalHeight * 0.44); ctx.lineTo(5, 1); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#a56b3d';
    ctx.beginPath(); ctx.moveTo(-4, 1); ctx.lineTo(-3, -totalHeight * 0.44); ctx.lineTo(0, -totalHeight * 0.42); ctx.lineTo(0, 1); ctx.closePath(); ctx.fill();

    const greens = variant % 2 === 0
      ? ['#8dcc61', '#58a34f', '#337d47']
      : ['#9bd56c', '#65ad56', '#3e8450'];
    const crownY = -totalHeight * 0.57;
    const lobes = variant === 0
      ? [{ x: 0, y: -s * 0.72, rx: s * 0.63, ry: s * 0.48 }, { x: -s * 0.36, y: -s * 0.2, rx: s * 0.62, ry: s * 0.48 }, { x: s * 0.34, y: -s * 0.16, rx: s * 0.59, ry: s * 0.46 }]
      : variant === 1
        ? [{ x: -s * 0.28, y: -s * 0.46, rx: s * 0.68, ry: s * 0.54 }, { x: s * 0.34, y: -s * 0.42, rx: s * 0.66, ry: s * 0.52 }, { x: 0, y: -s * 0.94, rx: s * 0.56, ry: s * 0.46 }]
        : variant === 2
          ? [{ x: 0, y: -s * 0.2, rx: s * 0.85, ry: s * 0.52 }, { x: -s * 0.12, y: -s * 0.78, rx: s * 0.66, ry: s * 0.55 }]
          : [{ x: -s * 0.38, y: -s * 0.25, rx: s * 0.57, ry: s * 0.46 }, { x: s * 0.39, y: -s * 0.22, rx: s * 0.58, ry: s * 0.46 }, { x: 0, y: -s * 0.76, rx: s * 0.68, ry: s * 0.54 }];

    lobes.forEach((lobe, index) => {
      ctx.save(); ctx.translate(sway + lobe.x, crownY + lobe.y);
      traceFacetedBlob(ctx, lobe.rx, lobe.ry, seed + index * 17);
      const fill = ctx.createLinearGradient(-lobe.rx, -lobe.ry, lobe.rx, lobe.ry);
      fill.addColorStop(0, greens[0]); fill.addColorStop(0.52, greens[1]); fill.addColorStop(1, greens[2]);
      ctx.fillStyle = fill; ctx.fill();
      ctx.strokeStyle = 'rgba(37, 104, 55, 0.58)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = 'rgba(255, 250, 199, 0.18)';
      ctx.beginPath(); ctx.ellipse(-lobe.rx * 0.23, -lobe.ry * 0.27, lobe.rx * 0.28, lobe.ry * 0.18, -0.3, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    });
    ctx.restore();
  }

  private drawRockGroup(landmark: MapLandmark): void {
    const seed = hashString(landmark.id);
    const count = 3 + seed % 3;
    for (let index = 0; index < count; index += 1) {
      const angle = seeded(seed, index) * Math.PI * 2;
      const distance = landmark.size * (0.12 + seeded(seed, index + 10) * 0.52);
      const base = project({
        x: landmark.position.x + Math.cos(angle) * distance,
        y: landmark.position.y + Math.sin(angle) * distance,
      });
      this.drawRock(base, (seed + index) % 5, landmark.size * (0.29 + seeded(seed, index + 20) * 0.21));
    }
  }

  private drawRock(base: Point, variant: number, size: number): void {
    const ctx = this.context;
    const height = size * (0.75 + variant * 0.08);
    const width = size * (1.08 + (variant % 2) * 0.28);
    drawGroundShadow(ctx, base, width * 0.95, size * 0.34, 0.85);
    ctx.save(); ctx.translate(base.x, base.y); ctx.rotate((variant - 2) * 0.16);
    traceFacetedBlob(ctx, width, size * 0.62, variant + 90, 0, -height * 0.47);
    const stone = ctx.createLinearGradient(-width, -height, width, size);
    stone.addColorStop(0, variant % 2 ? '#ead9b4' : '#d7cfb5');
    stone.addColorStop(0.48, '#aaa698');
    stone.addColorStop(1, WORLD_COLORS.rockDark);
    ctx.fillStyle = stone; ctx.fill();
    ctx.strokeStyle = 'rgba(255, 244, 210, 0.62)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = 'rgba(255, 248, 215, 0.17)';
    ctx.beginPath(); ctx.moveTo(-width * 0.64, -height * 0.52); ctx.lineTo(0, -height * 0.82);
    ctx.lineTo(width * 0.18, -height * 0.45); ctx.lineTo(-width * 0.12, -height * 0.18); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  private drawRuinWall(wall: MapLandmark): void {
    const ctx = this.context;
    const base = project(wall.position);
    const blocks = Math.max(4, Math.round(wall.size / 12));
    drawGroundShadow(ctx, base, wall.size * 0.56, 8, 0.8);
    ctx.save(); ctx.translate(base.x, base.y); ctx.rotate((wall.rotation ?? 0) * 0.65);
    for (let index = 0; index < blocks; index += 1) {
      const x = -wall.size / 2 + (index + 0.5) * (wall.size / blocks);
      const blockWidth = wall.size / blocks + 1;
      const blockHeight = 10 + ((index * 7) % 13);
      ctx.fillStyle = index % 2 ? '#a69d85' : '#beb293';
      ctx.fillRect(x - blockWidth / 2, -blockHeight, blockWidth, blockHeight);
      ctx.fillStyle = 'rgba(255, 243, 201, 0.25)'; ctx.fillRect(x - blockWidth / 2, -blockHeight, blockWidth, 3);
      ctx.strokeStyle = '#766f62'; ctx.lineWidth = 1; ctx.strokeRect(x - blockWidth / 2, -blockHeight, blockWidth, blockHeight);
    }
    ctx.restore();
  }
}
