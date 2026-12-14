import { Vec3 } from 'cc';
import type { Point } from '../core/types';

export const WORLD_SCALE = 0.018;
export const WORLD_ORIGIN = { x: 600, y: 337.5 } as const;

export function simulationToWorld(point: Point, visualHeight = 0): Vec3 {
  return new Vec3(
    (point.x - WORLD_ORIGIN.x) * WORLD_SCALE,
    visualHeight,
    (point.y - WORLD_ORIGIN.y) * WORLD_SCALE,
  );
}

export function worldToSimulation(world: Readonly<Vec3>): Point {
  return {
    x: world.x / WORLD_SCALE + WORLD_ORIGIN.x,
    y: world.z / WORLD_SCALE + WORLD_ORIGIN.y,
  };
}

