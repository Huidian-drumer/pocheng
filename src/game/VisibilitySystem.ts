import {
  CURRENT_SCENARIOS,
  FOG_CELL_SIZE,
  LAST_KNOWN_CONTACT_SECONDS,
  MUSTER_VISION_RADIUS,
  OBJECTIVE_VISION_RADIUS,
  UNIT_DEFINITIONS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from './constants';
import type { BattleState, Faction, FogState, Point, VisibilityState, VisionSource } from './types';

export function createVisibilityState(): VisibilityState {
  const columns = Math.ceil(WORLD_WIDTH / FOG_CELL_SIZE);
  const rows = Math.ceil(WORLD_HEIGHT / FOG_CELL_SIZE);
  return {
    cellSize: FOG_CELL_SIZE,
    columns,
    rows,
    cells: Array.from({ length: columns * rows }, () => 'unexplored' as FogState),
    sources: [],
    lastKnownContacts: [],
  };
}

export function updateVisibility(state: BattleState, faction: Faction): void {
  const visibility = state.visibility[faction];
  const previousCells = [...visibility.cells];
  const previous: VisibilityState = { ...visibility, cells: previousCells };
  visibility.cells = visibility.cells.map((cell) => (cell === 'visible' ? 'explored' : cell));
  visibility.sources = collectVisionSources(state, faction);

  for (let row = 0; row < visibility.rows; row += 1) {
    for (let column = 0; column < visibility.columns; column += 1) {
      const center = {
        x: column * visibility.cellSize + visibility.cellSize / 2,
        y: row * visibility.cellSize + visibility.cellSize / 2,
      };
      if (visibility.sources.some((source) => distance(center, source.position) <= source.radius)) {
        visibility.cells[row * visibility.columns + column] = 'visible';
      }
    }
  }

  const enemyFaction: Faction = faction === 'player' ? 'enemy' : 'player';
  const contacts = visibility.lastKnownContacts.filter((contact) => contact.expiresAt > state.elapsed);
  for (const enemy of state.units.filter((unit) => unit.faction === enemyFaction && unit.hp > 0)) {
    const visibleNow = isPositionVisible(visibility, enemy.position);
    const existingIndex = contacts.findIndex((contact) => contact.unitId === enemy.id);
    if (visibleNow) {
      if (existingIndex >= 0) contacts.splice(existingIndex, 1);
      continue;
    }

    if (isPositionVisible(previous, enemy.position)) {
      const contact = {
        unitId: enemy.id,
        type: enemy.type,
        faction: enemy.faction,
        position: { ...enemy.position },
        expiresAt: state.elapsed + LAST_KNOWN_CONTACT_SECONDS,
      };
      if (existingIndex >= 0) contacts[existingIndex] = contact;
      else contacts.push(contact);
    }
  }
  visibility.lastKnownContacts = contacts;

  for (const fortification of state.fortifications) {
    if (fortification.faction === faction || isPositionVisible(visibility, fortification.position)) {
      fortification.discoveredBy[faction] = true;
    }
  }
}

export function isPositionVisible(visibility: VisibilityState, position: Point): boolean {
  return visibilityStateAt(visibility, position) === 'visible';
}

export function visibilityStateAt(visibility: VisibilityState, position: Point): FogState {
  const column = Math.max(0, Math.min(visibility.columns - 1, Math.floor(position.x / visibility.cellSize)));
  const row = Math.max(0, Math.min(visibility.rows - 1, Math.floor(position.y / visibility.cellSize)));
  return visibility.cells[row * visibility.columns + column] ?? 'unexplored';
}

function collectVisionSources(state: BattleState, faction: Faction): VisionSource[] {
  const sources: VisionSource[] = state.units
    .filter((unit) => unit.faction === faction && unit.hp > 0)
    .map((unit) => ({ position: { ...unit.position }, radius: UNIT_DEFINITIONS[unit.type].visionRadius }));

  if (state.objective.owner === faction && state.objective.hp > 0) {
    sources.push({ position: { ...state.objective.position }, radius: OBJECTIVE_VISION_RADIUS });
  }

  for (const strongpoint of state.strongpoints) {
    if (strongpoint.owner === faction && strongpoint.status !== 'contested') {
      sources.push({ position: { ...strongpoint.position }, radius: strongpoint.visionRadius });
    }
  }

  const originPoints = CURRENT_SCENARIOS[state.phase].spawnPoints[faction];
  if (originPoints.length > 0) {
    const origin = originPoints.reduce(
      (sum, point) => ({ x: sum.x + point.x / originPoints.length, y: sum.y + point.y / originPoints.length }),
      { x: 0, y: 0 },
    );
    sources.push({ position: origin, radius: MUSTER_VISION_RADIUS });
  }
  return sources;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
