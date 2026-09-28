import { hasGroundLineOfSight, type GroundNavigationMap } from './groundNavigation';
import { G1_ROLE_DEFINITIONS } from './roleDefinitions';
import type { ControlFaction, Point, SquadState } from './types';

const ROLE_VISION_MULTIPLIER = Object.freeze({
  infantry: 3,
  spearman: 3.1,
  archer: 3.8,
  shield: 2.8,
} as const);

export interface StaticVisionSource {
  readonly position: Readonly<Point>;
  readonly radius: number;
}

export interface SquadVisibilityOptions {
  /** G2 historically used radius-only public observation; opt in per mode. */
  readonly requireLineOfSight?: boolean;
}

export function squadVisionRange(squad: Pick<SquadState, 'role'>): number {
  const definition = G1_ROLE_DEFINITIONS[squad.role];
  return definition.attackRange + definition.moveSpeed * ROLE_VISION_MULTIPLIER[squad.role];
}

/** Hidden enemy coordinates never need to be supplied to an AI using this view. */
export function visibleEnemySquads(
  squads: readonly Readonly<SquadState>[],
  observerFaction: ControlFaction,
  map: Readonly<GroundNavigationMap>,
  staticSources: readonly Readonly<StaticVisionSource>[] = [],
  options: Readonly<SquadVisibilityOptions> = {},
): readonly Readonly<SquadState>[] {
  const own = squads.filter((squad) => squad.alive && squad.faction === observerFaction);
  return squads.filter((enemy) => enemy.alive
    && enemy.faction !== observerFaction
    && (own.some((source) => isVisibleFromSquad(source, enemy, map, options.requireLineOfSight === true))
      || staticSources.some((source) => pointDistance(source.position, enemy.position) <= source.radius
        && (!options.requireLineOfSight || hasGroundLineOfSight(map, source.position, enemy.position)))));
}

function isVisibleFromSquad(
  source: Readonly<SquadState>,
  enemy: Readonly<SquadState>,
  map: Readonly<GroundNavigationMap>,
  requireLineOfSight: boolean,
): boolean {
  return pointDistance(source.position, enemy.position) <= squadVisionRange(source)
    && (!requireLineOfSight || hasGroundLineOfSight(map, source.position, enemy.position));
}

function pointDistance(left: Readonly<Point>, right: Readonly<Point>): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}
