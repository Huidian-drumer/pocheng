import { findGroundPath } from '../g1/groundNavigation';
import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import type { Point } from '../g1/types';
import { FRONTIER_VILLAGE_MAP, pathDistance, pointDistance } from '../g2/FrontierVillageMap';
import type { MapGameplayDefinition, ObjectiveId } from '../g2/types';
import { G3_OBJECTIVE_PRIORITY, G3_THREAT_RULES } from './G3DefenseConfig';
import type { DefenseAIObservationView, ObjectiveThreatAssessment } from './types';

/** Pure, deterministic threat scoring based only on the legal AI observation. */
export function assessObjectiveThreats(
  observation: Readonly<DefenseAIObservationView>,
  mapDefinition: Readonly<MapGameplayDefinition> = FRONTIER_VILLAGE_MAP,
): readonly ObjectiveThreatAssessment[] {
  return deepFreeze(G3_OBJECTIVE_PRIORITY
    .map((objectiveId) => assessObjective(observation, objectiveId, mapDefinition)));
}

function assessObjective(
  observation: Readonly<DefenseAIObservationView>,
  objectiveId: ObjectiveId,
  mapDefinition: Readonly<MapGameplayDefinition>,
): ObjectiveThreatAssessment {
  const objective = observation.objectives.find((candidate) => candidate.id === objectiveId);
  if (!objective) throw new Error(`Missing public objective ${objectiveId}.`);
  const distances = observation.visibleEnemies.map((enemy) => ({
    enemy,
    distance: legalPathDistance(enemy.position, objective.position, mapDefinition),
  }));
  const influential = distances.filter((entry) => entry.distance <= G3_THREAT_RULES.objectiveInfluenceRadius);
  const visibleRoleScore = influential.reduce((sum, entry) => sum + G3_THREAT_RULES.roleScore[entry.enemy.role], 0);
  const proximityScore = influential.reduce((sum, entry) => sum + G3_THREAT_RULES.nearObjectiveBonus
    * (1 - entry.distance / G3_THREAT_RULES.objectiveInfluenceRadius), 0);
  const attackerCapturing = objective.status === 'CAPTURING' && objective.capturingFaction === 'BLUE';
  const attackerOwns = objective.owner === 'BLUE';
  const capturePressureScore = attackerCapturing
    ? G3_THREAT_RULES.capturePressureMaximum * Math.max(0.15, objective.captureProgress)
    : attackerOwns ? G3_THREAT_RULES.capturePressureMaximum * 0.55 : 0;
  const commandVisibleNearby = objectiveId === 'COMMAND' && distances.some((entry) => entry.distance
    <= objective.radius + 100);
  const commandCritical = objectiveId === 'COMMAND' && (attackerCapturing || commandVisibleNearby);
  const commandCriticalBonus = commandCritical ? G3_THREAT_RULES.commandCriticalBonus : 0;
  const total = visibleRoleScore + proximityScore + capturePressureScore + commandCriticalBonus;
  return {
    objectiveId,
    status: objective.status,
    captureProgress: objective.captureProgress,
    nearestVisibleEnemyDistance: distances.length > 0
      ? Math.min(...distances.map((entry) => entry.distance))
      : null,
    massAttackObserved: influential.length >= G3_THREAT_RULES.observedMassAttackMinimumSquads,
    commandCritical,
    breakdown: {
      visibleEnemyCount: influential.length,
      visibleRoleScore,
      proximityScore,
      capturePressureScore,
      commandCriticalBonus,
      total,
    },
  };
}

function legalPathDistance(
  from: Point,
  to: Point,
  mapDefinition: Readonly<MapGameplayDefinition>,
): number {
  const path = findGroundPath(
    mapDefinition.groundNavigation,
    from,
    to,
    G1_ROLE_DEFINITIONS.infantry.radius,
  );
  return path.length > 0 ? pathDistance(path, from) : pointDistance(from, to) * 1.75;
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
