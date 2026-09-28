import {
  G3_DEFAULT_NORTH_WEST_CONFIG,
  G3_EAST_SOUTH_CONFIG,
  type G3FormalHalfConfig,
} from '../g3/G3DefenseConfig';
import { G4PlaythroughDriver, type G4PlaythroughSummary } from './G4PlaythroughDriver';
import type {
  G4PlayabilityTuningOverride,
  G4PlaythroughRoute,
  G4SecondaryEffectTelemetry,
  G4SecondaryEffectTelemetryByObjective,
  G4SecondaryObjectiveId,
} from './types';

export type G41RallyConfigId = 'NORTH_WEST' | 'EAST_SOUTH';

export interface G41PlaythroughPlan {
  runId: string;
  route: G4PlaythroughRoute;
  rallyConfigId: G41RallyConfigId;
  sampleNumber: number;
  config: G3FormalHalfConfig;
}

export interface G41PlaythroughRunRecord extends G4PlaythroughSummary {
  runId: string;
  sampleNumber: number;
  rallyConfigId: G41RallyConfigId;
  timingProfile: 'PLAYABILITY_TIMING_CANDIDATE_A';
  combatDamageMultiplier: number;
  baseReinforcementCooldownSeconds: number;
  firstEnemyObservedAt: number | null;
  secondaryEffects: G4SecondaryEffectTelemetryByObjective;
}

export interface G41NumericStatistics {
  count: number;
  minimum: number;
  maximum: number;
  p50: number;
  mean: number;
}

export interface G41RunGroupStatistics {
  sampleCount: number;
  coreSuccessCount: number;
  timeoutCount: number;
  duration: G41NumericStatistics;
  firstCombatDamageAt: G41NumericStatistics | null;
  firstEnemyObservedAt: G41NumericStatistics | null;
  meanAttackerLosses: number;
  meanDefenderLosses: number;
  meanReinforcementCount: number;
  meanReserveResponseCount: number;
}

export interface G41SecondaryEffectStatistics {
  objectiveId: G4SecondaryObjectiveId;
  activationCount: number;
  activationRate: number;
  activationCycles: G41NumericStatistics | null;
  activatedAt: G41NumericStatistics | null;
  remainingCombatTimeAtActivation: G41NumericStatistics | null;
  activeSeconds: G41NumericStatistics | null;
  reinforcementSpawnsAfterActivation: G41NumericStatistics | null;
  additionalCpSpent: G41NumericStatistics | null;
  cpBlockedAttemptCount: G41NumericStatistics | null;
  reinforcementWaitSeconds: G41NumericStatistics | null;
  cpRegenDenied: G41NumericStatistics | null;
  observedReinforcementIntervals: G41NumericStatistics | null;
  additionalCooldownScheduled: G41NumericStatistics | null;
}

export type G41TimingAssessment =
  | 'TARGET_RANGE'
  | 'PLAYABILITY_TOO_FAST'
  | 'PLAYABILITY_TOO_SLOW'
  | 'REVIEW_BAND';

export interface G41PlayabilityAggregation {
  timingProfile: 'PLAYABILITY_TIMING_CANDIDATE_A';
  sampleCount: number;
  runs: readonly G41PlaythroughRunRecord[];
  overall: G41RunGroupStatistics;
  byRoute: Readonly<Record<G4PlaythroughRoute, G41RunGroupStatistics>>;
  byRally: Readonly<Record<G41RallyConfigId, G41RunGroupStatistics>>;
  secondaryEffects: Readonly<Record<G4SecondaryObjectiveId, G41SecondaryEffectStatistics>>;
  timingAssessment: G41TimingAssessment;
  playerPressure: 'OK' | 'TOO_LOW' | 'TOO_HIGH';
  rejectedPlayerCommandCount: number;
  filteredPlayerCommandCount: number;
}

const ROUTES: readonly G4PlaythroughRoute[] = Object.freeze([
  'DIRECT_COMMAND_RUSH',
  'BARRACKS_FIRST',
  'WORKSHOP_FIRST',
  'GRANARY_FIRST',
  'FEINT_SWITCH',
]);

const RALLIES: Readonly<Record<G41RallyConfigId, G3FormalHalfConfig>> = Object.freeze({
  NORTH_WEST: G3_DEFAULT_NORTH_WEST_CONFIG,
  EAST_SOUTH: G3_EAST_SOUTH_CONFIG,
});

/**
 * Fifteen deterministic complete runs. Every route has three samples, all four
 * non-feint routes cross NORTH+WEST and EAST+SOUTH, and Feint crosses both too.
 */
export const G41_PLAYTHROUGH_MATRIX: readonly G41PlaythroughPlan[] = Object.freeze(
  ROUTES.flatMap((route, routeIndex) => {
    const configOrder: readonly G41RallyConfigId[] = routeIndex % 2 === 0
      ? ['NORTH_WEST', 'EAST_SOUTH', 'NORTH_WEST']
      : ['EAST_SOUTH', 'NORTH_WEST', 'EAST_SOUTH'];
    return configOrder.map((rallyConfigId, sampleIndex) => Object.freeze({
      runId: `${route}:${rallyConfigId}:${sampleIndex + 1}`,
      route,
      rallyConfigId,
      sampleNumber: sampleIndex + 1,
      config: RALLIES[rallyConfigId],
    }));
  }),
);

export function runG41PlayabilityAggregation(
  matrix: readonly G41PlaythroughPlan[] = G41_PLAYTHROUGH_MATRIX,
  tuningOverride?: Readonly<G4PlayabilityTuningOverride>,
): Readonly<G41PlayabilityAggregation> {
  const records = matrix.map((plan) => runPlan(plan, tuningOverride));
  return buildG41PlayabilityAggregation(records);
}

export function buildG41PlayabilityAggregation(
  records: readonly G41PlaythroughRunRecord[],
): Readonly<G41PlayabilityAggregation> {
  assertAggregationCoverage(records);
  const overall = groupStatistics(records);
  const timingAssessment = assessTiming(overall.duration.p50);
  const easySuccesses = records.filter((record) => record.reason === 'CORE_SUCCESS' && record.attackerLosses <= 1).length;
  const playerPressure = records.filter((record) => record.reason === 'TIMEOUT').length > records.length / 2
    ? 'TOO_HIGH'
    : easySuccesses > records.length / 2
      ? 'TOO_LOW'
      : 'OK';

  return deepFreeze({
    timingProfile: 'PLAYABILITY_TIMING_CANDIDATE_A' as const,
    sampleCount: records.length,
    runs: records.map(cloneRun),
    overall,
    byRoute: Object.fromEntries(ROUTES.map((route) => [
      route,
      groupStatistics(records.filter((record) => record.route === route)),
    ])) as Record<G4PlaythroughRoute, G41RunGroupStatistics>,
    byRally: Object.fromEntries((Object.keys(RALLIES) as G41RallyConfigId[]).map((rally) => [
      rally,
      groupStatistics(records.filter((record) => record.rallyConfigId === rally)),
    ])) as Record<G41RallyConfigId, G41RunGroupStatistics>,
    secondaryEffects: {
      BARRACKS: effectStatistics('BARRACKS', records),
      WORKSHOP: effectStatistics('WORKSHOP', records),
      GRANARY: effectStatistics('GRANARY', records),
    },
    timingAssessment,
    playerPressure,
    rejectedPlayerCommandCount: sum(records.map((record) => record.rejectedPlayerCommands)),
    filteredPlayerCommandCount: sum(records.map((record) => record.filteredPlayerCommands)),
  });
}

function runPlan(
  plan: G41PlaythroughPlan,
  tuningOverride?: Readonly<G4PlayabilityTuningOverride>,
): G41PlaythroughRunRecord {
  const driver = new G4PlaythroughDriver({
    route: plan.route,
    config: plan.config,
    timingProfile: 'PLAYABILITY_TIMING_CANDIDATE_A',
    tuningOverride,
  });
  const summary = driver.runToCompletion();
  const trace = driver.getFullTrace();
  const firstEnemyObservedAt = trace.g3Events.find((event) =>
    event.kind === 'OBSERVATION_EVALUATED'
    && Number(event.details.visibleEnemyCount ?? 0) > 0)?.timeSeconds ?? null;
  return deepFreeze({
    ...summary,
    runId: plan.runId,
    sampleNumber: plan.sampleNumber,
    rallyConfigId: plan.rallyConfigId,
    timingProfile: 'PLAYABILITY_TIMING_CANDIDATE_A' as const,
    combatDamageMultiplier: driver.getRuntime().getSnapshot().timing.combatDamageMultiplier,
    baseReinforcementCooldownSeconds: driver.getRuntime().getSnapshot().timing.baseReinforcementCooldownSeconds,
    firstEnemyObservedAt,
    secondaryEffects: cloneEffects(driver.getRuntime().getSnapshot().result!.secondaryEffects),
  });
}

function assertAggregationCoverage(records: readonly G41PlaythroughRunRecord[]): void {
  if (records.length < 15) throw new RangeError('G4.1 aggregation requires at least 15 complete playthroughs.');
  for (const route of ROUTES) {
    const routeRecords = records.filter((record) => record.route === route);
    if (routeRecords.length < 3) throw new RangeError(`${route} requires at least three samples.`);
    if (!routeRecords.some((record) => record.rallyConfigId === 'NORTH_WEST')
      || !routeRecords.some((record) => record.rallyConfigId === 'EAST_SOUTH')) {
      throw new RangeError(`${route} must be sampled with both approved Rally configurations.`);
    }
  }
}

function groupStatistics(records: readonly G41PlaythroughRunRecord[]): G41RunGroupStatistics {
  if (records.length === 0) throw new RangeError('Cannot aggregate an empty playthrough group.');
  const firstContacts = records.flatMap((record) => record.firstEnemyObservedAt === null
    ? []
    : [record.firstEnemyObservedAt]);
  const firstDamage = records.flatMap((record) => record.firstCombatDamageAt === null
    ? []
    : [record.firstCombatDamageAt]);
  return {
    sampleCount: records.length,
    coreSuccessCount: records.filter((record) => record.reason === 'CORE_SUCCESS').length,
    timeoutCount: records.filter((record) => record.reason === 'TIMEOUT').length,
    duration: numericStatistics(records.map((record) => record.combatDuration)),
    firstCombatDamageAt: firstDamage.length > 0 ? numericStatistics(firstDamage) : null,
    firstEnemyObservedAt: firstContacts.length > 0 ? numericStatistics(firstContacts) : null,
    meanAttackerLosses: mean(records.map((record) => record.attackerLosses)),
    meanDefenderLosses: mean(records.map((record) => record.defenderLosses)),
    meanReinforcementCount: mean(records.map((record) => record.reinforcementCount)),
    meanReserveResponseCount: mean(records.map((record) => record.aiReserveResponses)),
  };
}

function effectStatistics(
  objectiveId: G4SecondaryObjectiveId,
  records: readonly G41PlaythroughRunRecord[],
): G41SecondaryEffectStatistics {
  const effects = records.map((record) => record.secondaryEffects[objectiveId]);
  const active = effects.filter((effect) => effect.activatedAt !== null);
  return {
    objectiveId,
    activationCount: active.length,
    activationRate: round(active.length / records.length),
    activationCycles: optionalStats(active.map((effect) => effect.activationCount)),
    activatedAt: nullableStats(active, (effect) => effect.activatedAt),
    remainingCombatTimeAtActivation: nullableStats(active, (effect) => effect.remainingCombatTimeAtActivation),
    activeSeconds: optionalStats(active.map((effect) => effect.activeSeconds)),
    reinforcementSpawnsAfterActivation: optionalStats(active.map((effect) => effect.reinforcementSpawnsAfterActivation)),
    additionalCpSpent: optionalStats(active.map((effect) => effect.additionalCpSpent)),
    cpBlockedAttemptCount: optionalStats(active.map((effect) => effect.cpBlockedAttemptCount)),
    reinforcementWaitSeconds: optionalStats(active.map((effect) => effect.reinforcementWaitSeconds)),
    cpRegenDenied: optionalStats(active.map((effect) => effect.cpRegenDenied)),
    observedReinforcementIntervals: optionalStats(active.flatMap((effect) => effect.observedReinforcementIntervals)),
    additionalCooldownScheduled: optionalStats(active.map((effect) => effect.additionalCooldownScheduled)),
  };
}

function nullableStats(
  effects: readonly Readonly<G4SecondaryEffectTelemetry>[],
  select: (effect: Readonly<G4SecondaryEffectTelemetry>) => number | null,
): G41NumericStatistics | null {
  return optionalStats(effects.flatMap((effect) => {
    const value = select(effect);
    return value === null ? [] : [value];
  }));
}

function optionalStats(values: readonly number[]): G41NumericStatistics | null {
  return values.length > 0 ? numericStatistics(values) : null;
}

function numericStatistics(values: readonly number[]): G41NumericStatistics {
  if (values.length === 0) throw new RangeError('Numeric statistics require at least one value.');
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const p50 = sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
  return {
    count: sorted.length,
    minimum: round(sorted[0]),
    maximum: round(sorted.at(-1)!),
    p50: round(p50),
    mean: mean(sorted),
  };
}

function assessTiming(p50: number): G41TimingAssessment {
  if (p50 < 70) return 'PLAYABILITY_TOO_FAST';
  if (p50 > 170) return 'PLAYABILITY_TOO_SLOW';
  if (p50 >= 90 && p50 <= 150) return 'TARGET_RANGE';
  return 'REVIEW_BAND';
}

function cloneRun(record: G41PlaythroughRunRecord): G41PlaythroughRunRecord {
  return {
    ...record,
    secondaryCaptureOrder: [...record.secondaryCaptureOrder],
    filteredCommandReasons: { ...record.filteredCommandReasons },
    secondaryEffects: cloneEffects(record.secondaryEffects),
  };
}

function cloneEffects(effects: G4SecondaryEffectTelemetryByObjective): G4SecondaryEffectTelemetryByObjective {
  return {
    BARRACKS: cloneEffect(effects.BARRACKS),
    WORKSHOP: cloneEffect(effects.WORKSHOP),
    GRANARY: cloneEffect(effects.GRANARY),
  };
}

function cloneEffect(effect: Readonly<G4SecondaryEffectTelemetry>): G4SecondaryEffectTelemetry {
  return { ...effect, observedReinforcementIntervals: [...effect.observedReinforcementIntervals] };
}

function mean(values: readonly number[]): number {
  return round(sum(values) / values.length);
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function round(value: number): number {
  return Number(value.toFixed(2));
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
