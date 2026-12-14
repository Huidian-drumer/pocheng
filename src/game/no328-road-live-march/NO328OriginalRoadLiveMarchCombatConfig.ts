import { NO328_BREAKTHROUGH_B0 } from '../breakthrough/BreakthroughB0Config';
import type { GameplayRole, Point } from '../g1/types';

export interface RoadLiveMarchDefenderBinding {
  readonly squadId: string;
  readonly role: GameplayRole;
  readonly position: Readonly<Point>;
}

export interface RoadLiveMarchStationBinding {
  readonly id: string;
  readonly point: Readonly<Point>;
  readonly roles: readonly GameplayRole[];
}

export const ROAD_LIVE_MARCH_COMBAT_BINDING = deepFreeze({
  config: NO328_BREAKTHROUGH_B0,
  structureCenters: {
    TOWER_01: { x: 660, y: 450 },
    CORE_01: { x: 350, y: 1010 },
  },
  coreBoundary: {
    minX: 303.17706,
    maxX: 396.82284,
    approachY: 964.94893,
  },
  defenders: [
    { squadId: 'red-infantry-main', role: 'infantry', position: { x: 650, y: 350 } },
    { squadId: 'red-spearman-flank', role: 'spearman', position: { x: 700, y: 750 } },
    { squadId: 'red-shield-core', role: 'shield', position: { x: 390, y: 850 } },
    { squadId: 'red-archer-core', role: 'archer', position: { x: 350, y: 875 } },
  ] satisfies readonly RoadLiveMarchDefenderBinding[],
  coreStations: [
    { id: 'CORE:MELEE:LEFT', point: { x: 322, y: 943 }, roles: ['infantry', 'spearman', 'shield'] },
    { id: 'CORE:MELEE:CENTER', point: { x: 350, y: 943 }, roles: ['infantry', 'spearman', 'shield'] },
    { id: 'CORE:MELEE:RIGHT', point: { x: 378, y: 943 }, roles: ['infantry', 'spearman', 'shield'] },
    { id: 'CORE:RANGED:LEFT', point: { x: 306, y: 890 }, roles: ['archer'] },
    { id: 'CORE:RANGED:CENTER', point: { x: 350, y: 886 }, roles: ['archer'] },
    { id: 'CORE:RANGED:RIGHT', point: { x: 394, y: 890 }, roles: ['archer'] },
  ] satisfies readonly RoadLiveMarchStationBinding[],
});

function deepFreeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach((entry) => deepFreeze(entry));
  }
  return value;
}
