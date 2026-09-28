import type { ObjectiveObservationView } from '../g2/types';
import type {
  AIOwnSquadView,
  AIVisibleEnemySquadView,
  DefenseAIObservationView,
  DefenderSquadPlan,
} from './types';

/**
 * Removes path/order-authority data from the G2 view before the rule AI sees
 * it. Hidden enemies never enter this function's output.
 */
export function createDefenseAIObservation(
  source: Readonly<ObjectiveObservationView>,
  plans: ReadonlyMap<string, Readonly<DefenderSquadPlan>>,
): DefenseAIObservationView {
  if (source.observerFaction !== 'RED') throw new RangeError('Defense AI observation must be built for RED.');
  const ownSquads = source.squads
    .filter((squad) => squad.faction === 'RED')
    .map((squad): AIOwnSquadView => {
      const plan = plans.get(squad.squadId);
      if (!plan) throw new Error(`Missing defense plan for own squad ${squad.squadId}.`);
      return {
        ...observedFields(squad),
        homeObjectiveId: plan.homeObjectiveId,
        defenseAnchor: { ...plan.defenseAnchor },
        centralReserve: plan.centralReserve,
      };
    });
  const visibleEnemies = source.squads
    .filter((squad) => squad.faction === 'BLUE' && squad.visibility === 'VISIBLE_ENEMY')
    .map((squad): AIVisibleEnemySquadView => ({
      ...observedFields(squad),
      visibility: 'VISIBLE_ENEMY',
    }));
  return deepFreeze({
    observerFaction: 'RED' as const,
    tick: source.tick,
    halfStatus: source.halfStatus,
    objectives: source.objectives.map((objective) => ({ ...objective, position: { ...objective.position } })),
    ownSquads,
    visibleEnemies,
  });
}

function observedFields(squad: ObjectiveObservationView['squads'][number]) {
  return {
    squadId: squad.squadId,
    faction: squad.faction,
    role: squad.role,
    alive: squad.alive,
    hp: squad.hp,
    maxHp: squad.maxHp,
    position: { ...squad.position },
    order: squad.order,
  };
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
