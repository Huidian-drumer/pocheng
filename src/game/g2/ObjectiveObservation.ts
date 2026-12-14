import { visibleEnemySquads } from '../g1/SquadVisibility';
import type { ControlFaction, SquadState } from '../g1/types';
import { FRONTIER_VILLAGE_MAP } from './FrontierVillageMap';
import type {
  FrontierVillageSnapshot,
  MapGameplayDefinition,
  ObjectiveObservationView,
  ObservedSquadView,
} from './types';

export function createObjectiveObservation(
  snapshot: Readonly<FrontierVillageSnapshot>,
  observerFaction: ControlFaction,
  mapDefinition: Readonly<MapGameplayDefinition> = FRONTIER_VILLAGE_MAP,
): ObjectiveObservationView {
  const activeAttackerRallies = observerFaction === snapshot.config.attackerFaction
    ? snapshot.rallies.filter((rally) => rally.active).map((rally) => rally.id)
    : [];
  const visibleEnemyIds = new Set(visibleEnemySquads(
    snapshot.control.squads,
    observerFaction,
    mapDefinition.groundNavigation,
    activeAttackerRallies.map((id) => ({
      position: mapDefinition.rallies[id].deploymentZone.center,
      radius: mapDefinition.rallies[id].localVisionRadius,
    })),
  ).map((squad) => squad.squadId));
  const squads = snapshot.control.squads
    .filter((squad) => squad.faction === observerFaction
      || visibleEnemyIds.has(squad.squadId))
    .map((squad): ObservedSquadView => ({
      ...cloneSquad(squad),
      visibility: squad.faction === observerFaction ? 'OWN' : 'VISIBLE_ENEMY',
    }));
  const objectives = snapshot.objectives.map((state) => {
    const definition = mapDefinition.objectives[state.id];
    return { ...state, position: { ...definition.position }, radius: definition.radius };
  });
  return deepFreeze({
    observerFaction,
    tick: snapshot.tick,
    halfStatus: snapshot.halfStatus,
    objectives,
    squads,
  });
}

function cloneSquad(squad: Readonly<SquadState>): SquadState {
  return {
    ...squad,
    memberIds: [...squad.memberIds],
    position: { ...squad.position },
    path: squad.path.map((point) => ({ ...point })),
    target: squad.target ? { ...squad.target } : null,
    holdAnchor: squad.holdAnchor ? { ...squad.holdAnchor } : null,
    rally: { ...squad.rally },
  };
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}

