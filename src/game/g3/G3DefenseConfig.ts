import type { GameplayRole } from '../g1/types';
import type { FrontierVillageHalfConfig, ObjectiveId, RallyId } from '../g2/types';

export interface G3FormalHalfConfig extends FrontierVillageHalfConfig {
  attackerFaction: 'BLUE';
  defenderFaction: 'RED';
}

export const G3_FORMAL_RALLY_CONFIGS = Object.freeze([
  { attackerFaction: 'BLUE', defenderFaction: 'RED', primaryRally: 'NORTH_RALLY', secondaryRally: 'EAST_RALLY' },
  { attackerFaction: 'BLUE', defenderFaction: 'RED', primaryRally: 'NORTH_RALLY', secondaryRally: 'WEST_RALLY' },
  { attackerFaction: 'BLUE', defenderFaction: 'RED', primaryRally: 'EAST_RALLY', secondaryRally: 'NORTH_RALLY' },
  { attackerFaction: 'BLUE', defenderFaction: 'RED', primaryRally: 'EAST_RALLY', secondaryRally: 'SOUTH_RALLY' },
  { attackerFaction: 'BLUE', defenderFaction: 'RED', primaryRally: 'SOUTH_RALLY', secondaryRally: 'EAST_RALLY' },
  { attackerFaction: 'BLUE', defenderFaction: 'RED', primaryRally: 'SOUTH_RALLY', secondaryRally: 'WEST_RALLY' },
  { attackerFaction: 'BLUE', defenderFaction: 'RED', primaryRally: 'WEST_RALLY', secondaryRally: 'NORTH_RALLY' },
  { attackerFaction: 'BLUE', defenderFaction: 'RED', primaryRally: 'WEST_RALLY', secondaryRally: 'SOUTH_RALLY' },
] as const satisfies readonly G3FormalHalfConfig[]);

export const G3_DEFAULT_NORTH_WEST_CONFIG: G3FormalHalfConfig = Object.freeze({
  attackerFaction: 'BLUE',
  defenderFaction: 'RED',
  primaryRally: 'NORTH_RALLY',
  secondaryRally: 'WEST_RALLY',
});

export const G3_EAST_SOUTH_CONFIG: G3FormalHalfConfig = Object.freeze({
  attackerFaction: 'BLUE',
  defenderFaction: 'RED',
  primaryRally: 'EAST_RALLY',
  secondaryRally: 'SOUTH_RALLY',
});

export const G3_AI_DEFENSE_TUNING = Object.freeze({
  fixedStepSeconds: 0.05,
  directorIntervalSeconds: 1,
  minimumCommitmentSeconds: 2,
  commandEmergencyCaptureProgress: 0.5,
  pursuitMaximumDistance: 140,
  pursuitMaximumSeconds: 3,
  legalLastKnownMaximumSeconds: 3,
  centralReserveMinimumSquads: 1,
  objectiveMinimumGarrisonSquads: 1,
});

export const G3_COMMAND_POINT_RULES = Object.freeze({
  initial: 5,
  maximum: 10,
  baseRegenPerSecond: 0.5,
  workshopLostRegenMultiplier: 0.8,
});

export const G3_REINFORCEMENT_RULES = Object.freeze({
  baseCost: 3,
  barracksLostCost: 4,
  baseCooldownSeconds: 12,
  granaryLostCooldownSeconds: 18,
  supplyUnsafeEnemyRadius: 100,
  fieldSquadThreshold: 7,
  initialPool: Object.freeze({
    infantry: 2,
    spearman: 1,
    archer: 1,
    shield: 1,
  }) satisfies Readonly<Record<GameplayRole, number>>,
});

export const G3_THREAT_RULES = Object.freeze({
  roleScore: Object.freeze({
    infantry: 12,
    spearman: 13,
    archer: 11,
    shield: 15,
  }) satisfies Readonly<Record<GameplayRole, number>>,
  objectiveInfluenceRadius: 230,
  nearObjectiveBonus: 16,
  capturePressureMaximum: 120,
  commandCriticalBonus: 240,
  observedMassAttackMinimumSquads: 3,
  priorityScore: Object.freeze({
    commandCritical: 500,
    secondaryCapturing: 320,
    observedMassAttack: 240,
    secondaryStable: 120,
    boundedPursuit: 40,
  }),
});

export const G3_OBJECTIVE_PRIORITY: readonly ObjectiveId[] = Object.freeze([
  'COMMAND',
  'BARRACKS',
  'WORKSHOP',
  'GRANARY',
]);

export function isG3FormalRallyConfig(config: FrontierVillageHalfConfig): config is G3FormalHalfConfig {
  return G3_FORMAL_RALLY_CONFIGS.some((candidate) => sameConfig(candidate, config));
}

export function validateG3FormalRallyConfig(config: FrontierVillageHalfConfig): G3FormalHalfConfig {
  if (config.attackerFaction !== 'BLUE' || config.defenderFaction !== 'RED') {
    throw new RangeError('G3 AI Defense V0 requires BLUE attacker and RED defender.');
  }
  if (config.primaryRally === config.secondaryRally) {
    throw new RangeError('Primary and secondary Rally must be different.');
  }
  if (areOppositeRallies(config.primaryRally, config.secondaryRally)) {
    throw new RangeError('Opposite Rally pairs are OPPOSITE_PRODUCT_DEFERRED for G3.');
  }
  if (!isG3FormalRallyConfig(config)) {
    throw new RangeError('Only the eight directed adjacent Rally configurations are formal G3 product configurations.');
  }
  return Object.freeze({ ...config });
}

export function areOppositeRallies(first: RallyId, second: RallyId): boolean {
  return (first === 'NORTH_RALLY' && second === 'SOUTH_RALLY')
    || (first === 'SOUTH_RALLY' && second === 'NORTH_RALLY')
    || (first === 'EAST_RALLY' && second === 'WEST_RALLY')
    || (first === 'WEST_RALLY' && second === 'EAST_RALLY');
}

function sameConfig(left: FrontierVillageHalfConfig, right: FrontierVillageHalfConfig): boolean {
  return left.attackerFaction === right.attackerFaction
    && left.defenderFaction === right.defenderFaction
    && left.primaryRally === right.primaryRally
    && left.secondaryRally === right.secondaryRally;
}

