import type { Faction, Point } from '../../game/types';

export const WORLD_COLORS = {
  grassLight: '#b8dc76',
  grassMid: '#8fc45f',
  grassDark: '#5b984f',
  soilLight: '#d9ad6c',
  soilMid: '#b37b49',
  soilDark: '#7b5139',
  roadLight: '#f1d69a',
  roadMid: '#d4ad70',
  roadDark: '#9b6f4d',
  rockLight: '#d6c9a9',
  rockMid: '#9f9a88',
  rockDark: '#666b6b',
  woodLight: '#d59655',
  woodMid: '#9b6137',
  woodDark: '#5f3825',
  shadow: 'rgba(69, 87, 99, 0.22)',
  gold: '#f5c95f',
};

export const FACTION_COLORS: Record<Faction, { base: string; light: string; dark: string }> = {
  player: { base: '#2496dc', light: '#b8eaff', dark: '#12629c' },
  enemy: { base: '#e4544f', light: '#ffc7b9', dark: '#982f35' },
};

export function hashString(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

export function seeded(seed: number, salt = 0): number {
  const value = Math.sin(seed * 12.9898 + salt * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

export function applyWorldShadow(context: CanvasRenderingContext2D, scale = 1): void {
  context.shadowColor = WORLD_COLORS.shadow;
  context.shadowBlur = 16 * scale;
  context.shadowOffsetX = 11 * scale;
  context.shadowOffsetY = 13 * scale;
}

export function clearShadow(context: CanvasRenderingContext2D): void {
  context.shadowColor = 'transparent';
  context.shadowBlur = 0;
  context.shadowOffsetX = 0;
  context.shadowOffsetY = 0;
}

export function drawGroundShadow(
  context: CanvasRenderingContext2D,
  position: Point,
  radiusX: number,
  radiusY: number,
  alpha = 1,
): void {
  context.save();
  context.globalAlpha = alpha;
  context.fillStyle = WORLD_COLORS.shadow;
  context.filter = 'blur(4px)';
  context.beginPath();
  context.ellipse(position.x + 9, position.y + 8, radiusX, radiusY, -0.08, 0, Math.PI * 2);
  context.fill();
  context.restore();
}

export function traceFacetedBlob(
  context: CanvasRenderingContext2D,
  radiusX: number,
  radiusY: number,
  variant: number,
  centerX = 0,
  centerY = 0,
): void {
  const points = 9;
  context.beginPath();
  for (let index = 0; index < points; index += 1) {
    const angle = -Math.PI / 2 + (index / points) * Math.PI * 2;
    const wobble = 0.86 + seeded(variant, index) * 0.22;
    const x = centerX + Math.cos(angle) * radiusX * wobble;
    const y = centerY + Math.sin(angle) * radiusY * wobble;
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  }
  context.closePath();
}

export function drawIsoBox(
  context: CanvasRenderingContext2D,
  width: number,
  depth: number,
  height: number,
  colors: { top: string; left: string; right: string; line?: string },
): void {
  const hw = width / 2;
  const hd = depth / 2;
  context.fillStyle = colors.left;
  context.beginPath();
  context.moveTo(-hw, -height); context.lineTo(0, -height + hd);
  context.lineTo(0, hd); context.lineTo(-hw, 0); context.closePath(); context.fill();
  context.fillStyle = colors.right;
  context.beginPath();
  context.moveTo(0, -height + hd); context.lineTo(hw, -height);
  context.lineTo(hw, 0); context.lineTo(0, hd); context.closePath(); context.fill();
  context.fillStyle = colors.top;
  context.beginPath();
  context.moveTo(0, -height - hd); context.lineTo(hw, -height);
  context.lineTo(0, -height + hd); context.lineTo(-hw, -height); context.closePath(); context.fill();
  if (colors.line) {
    context.strokeStyle = colors.line;
    context.lineWidth = 1.5;
    context.stroke();
  }
}

