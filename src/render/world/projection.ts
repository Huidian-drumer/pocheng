import { WORLD_HEIGHT, WORLD_WIDTH } from '../../game/constants';
import type { Point } from '../../game/types';
import type { CameraState } from '../../camera/CameraController';

// A restrained isometric camera: the world remains an affine plane, so input can
// be mapped back to Simulation coordinates without leaking view objects into it.
const A = 0.92;
const B = 0.10;
const C = -0.035;
const D = 0.72;
const CENTER_WORLD = { x: WORLD_WIDTH / 2, y: WORLD_HEIGHT / 2 };
const CENTER_SCREEN = { x: WORLD_WIDTH / 2, y: 335 };
const DETERMINANT = A * D - B * C;

export function project(point: Point, elevation = 0): Point {
  const x = point.x - CENTER_WORLD.x;
  const y = point.y - CENTER_WORLD.y;
  return {
    x: CENTER_SCREEN.x + A * x + B * y,
    y: CENTER_SCREEN.y + C * x + D * y - elevation,
  };
}

export function unproject(point: Point): Point {
  const x = point.x - CENTER_SCREEN.x;
  const y = point.y - CENTER_SCREEN.y;
  return {
    x: CENTER_WORLD.x + (D * x - B * y) / DETERMINANT,
    y: CENTER_WORLD.y + (-C * x + A * y) / DETERMINANT,
  };
}

export function applyCameraTransform(context: CanvasRenderingContext2D, camera: Readonly<CameraState>): void {
  const focus = project(camera.center);
  context.translate(WORLD_WIDTH / 2, WORLD_HEIGHT / 2);
  context.scale(camera.zoom, camera.zoom);
  context.translate(-focus.x, -focus.y);
}

export function screenToWorld(point: Point, camera: Readonly<CameraState>): Point {
  const focus = project(camera.center);
  return unproject({
    x: focus.x + (point.x - WORLD_WIDTH / 2) / camera.zoom,
    y: focus.y + (point.y - WORLD_HEIGHT / 2) / camera.zoom,
  });
}

export function projectAngle(angle: number): number {
  const x = Math.cos(angle);
  const y = Math.sin(angle);
  return Math.atan2(C * x + D * y, A * x + B * y);
}

export function projectLength(length: number): number {
  return length * 0.78;
}

export function traceProjectedPolygon(
  context: CanvasRenderingContext2D,
  points: Point[],
  elevation = 0,
): void {
  context.beginPath();
  points.forEach((point, index) => {
    const screen = project(point, elevation);
    if (index === 0) context.moveTo(screen.x, screen.y);
    else context.lineTo(screen.x, screen.y);
  });
  context.closePath();
}

export function traceProjectedSmoothLine(
  context: CanvasRenderingContext2D,
  points: Point[],
  elevation = 0,
): void {
  const projected = points.map((point) => project(point, elevation));
  context.beginPath();
  context.moveTo(projected[0].x, projected[0].y);
  for (let index = 1; index < projected.length - 1; index += 1) {
    const current = projected[index];
    const next = projected[index + 1];
    context.quadraticCurveTo(
      current.x,
      current.y,
      (current.x + next.x) / 2,
      (current.y + next.y) / 2,
    );
  }
  const last = projected[projected.length - 1];
  context.lineTo(last.x, last.y);
}

export function polygonCenter(points: Point[]): Point {
  return points.reduce(
    (sum, point) => ({ x: sum.x + point.x / points.length, y: sum.y + point.y / points.length }),
    { x: 0, y: 0 },
  );
}
