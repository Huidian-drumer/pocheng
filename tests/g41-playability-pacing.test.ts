import { beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error The application intentionally omits Node typings; Vitest executes this evidence-only branch in Node.
import { mkdirSync, writeFileSync } from 'node:fs';
import { ControlSimulation } from '../src/game/g1/ControlSimulation';
import { G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import type { ControlSimulationFixture } from '../src/game/g1/VillageControlFixture';
import type { SquadState } from '../src/game/g1/types';
import {
  G3_DEFAULT_NORTH_WEST_CONFIG,
} from '../src/game/g3/G3DefenseConfig';
import {
  G4_DEV_FAST_MATCH_TIMING,
  G4_LEGACY_REFERENCE_TIMING,
  G4_PLAYABILITY_TIMING_CANDIDATE_A,
} from '../src/game/g4/G4FirstPlayableConfig';
import { G4HalfRuntime } from '../src/game/g4/G4HalfRuntime';
import {
  G41_PLAYTHROUGH_MATRIX,
  buildG41PlayabilityAggregation,
  runG41PlayabilityAggregation,
  type G41PlayabilityAggregation,
} from '../src/game/g4/G41PlayabilityAggregation';
import { G4PlaythroughDriver } from '../src/game/g4/G4PlaythroughDriver';

const TEST_ENV = (globalThis as typeof globalThis & {
  process?: { env?: Record<string, string | undefined> };
}).process?.env ?? {};

describe('G4.1 timing and symmetric damage candidate', () => {
  it('isolates candidate, legacy reference, and DEV_FAST timing', () => {
    expect(G4_PLAYABILITY_TIMING_CANDIDATE_A).toMatchObject({
      id: 'PLAYABILITY_TIMING_CANDIDATE_A',
      tuningStatus: 'PRODUCT_TEST_CANDIDATE',
      preparationSeconds: 15,
      combatSeconds: 150,
      releaseRecordEligible: false,
    });
    expect(G4_LEGACY_REFERENCE_TIMING).toMatchObject({
      id: 'LEGACY_REFERENCE', preparationSeconds: 30, combatSeconds: 420,
    });
    expect(G4_DEV_FAST_MATCH_TIMING).toMatchObject({
      id: 'DEV_FAST_MATCH', preparationSeconds: 5, combatSeconds: 180,
    });
    expect(G4_PLAYABILITY_TIMING_CANDIDATE_A).not.toBe(G4_LEGACY_REFERENCE_TIMING);
    expect(G4_PLAYABILITY_TIMING_CANDIDATE_A).not.toBe(G4_DEV_FAST_MATCH_TIMING);
  });

  it('freezes the first candidate modifiers without adding a second Secondary effect', () => {
    expect(G4_PLAYABILITY_TIMING_CANDIDATE_A).toMatchObject({
      combatDamageMultiplier: 0.55,
      baseReinforcementCooldownSeconds: 10,
      secondaryModifiers: {
        reinforcementCpCostDelta: 2,
        cpRegenMultiplier: 0.6,
        reinforcementCooldownMultiplier: 2,
      },
    });
    expect(Object.keys(G4_PLAYABILITY_TIMING_CANDIDATE_A.secondaryModifiers).sort()).toEqual([
      'cpRegenMultiplier',
      'reinforcementCooldownMultiplier',
      'reinforcementCpCostDelta',
    ]);
    expect(G4_LEGACY_REFERENCE_TIMING.baseReinforcementCooldownSeconds).toBe(12);
    expect(G4_DEV_FAST_MATCH_TIMING.baseReinforcementCooldownSeconds).toBe(12);
  });

  it('applies the global damage multiplier symmetrically to BLUE and RED', () => {
    const fixture = symmetricInfantryFixture();
    const simulation = new ControlSimulation(fixture, {
      combatDamageMultiplier: G4_PLAYABILITY_TIMING_CANDIDATE_A.combatDamageMultiplier,
    });
    simulation.createCommandPort('blue-test').issue('blue-attack', {
      kind: 'ATTACK', squadId: 'blue-infantry', targetSquadId: 'red-infantry',
    });
    simulation.createCommandPort('red-test').issue('red-attack', {
      kind: 'ATTACK', squadId: 'red-infantry', targetSquadId: 'blue-infantry',
    });
    simulation.step(0.05);
    const [blue, red] = simulation.getSnapshot().squads;
    const expectedDamage = G1_ROLE_DEFINITIONS.infantry.baseDamage
      * G4_PLAYABILITY_TIMING_CANDIDATE_A.combatDamageMultiplier;
    expect(blue.maxHp - blue.hp).toBeCloseTo(expectedDamage, 8);
    expect(red.maxHp - red.hp).toBeCloseTo(expectedDamage, 8);
  });

  it('keeps alternative damage comparisons isolated from the selected candidate', () => {
    const comparison = new G4HalfRuntime({
      config: G3_DEFAULT_NORTH_WEST_CONFIG,
      timingProfile: 'PLAYABILITY_TIMING_CANDIDATE_A',
      tuningOverride: { combatDamageMultiplier: 0.65 },
    });
    const high = new G4HalfRuntime({
      config: G3_DEFAULT_NORTH_WEST_CONFIG,
      timingProfile: 'PLAYABILITY_TIMING_CANDIDATE_A',
      tuningOverride: { combatDamageMultiplier: 0.75 },
    });
    expect(comparison.getSnapshot().timing.combatDamageMultiplier).toBe(0.65);
    expect(high.getSnapshot().timing.combatDamageMultiplier).toBe(0.75);
    expect(comparison.getSnapshot().timing.baseReinforcementCooldownSeconds).toBe(10);
    expect(high.getSnapshot().timing.baseReinforcementCooldownSeconds).toBe(10);
    expect(G4_PLAYABILITY_TIMING_CANDIDATE_A.combatDamageMultiplier).toBe(0.55);
  });
});

describe('G4.1 QA command filtering', () => {
  it('preflights alive/state/target/position legality without changing authority validation', () => {
    const driver = new G4PlaythroughDriver({
      route: 'DIRECT_COMMAND_RUSH',
      config: G3_DEFAULT_NORTH_WEST_CONFIG,
      timingProfile: 'PLAYABILITY_TIMING_CANDIDATE_A',
    });
    expect(driver.preflightCommand({ kind: 'HOLD', squadId: 'blue-infantry-primary-1' }))
      .toBe('PHASE_NOT_COMBAT');
    driver.startCombat();
    expect(driver.preflightCommand({ kind: 'SELECT', squadId: 'missing-blue-squad' }))
      .toBe('SQUAD_UNAVAILABLE');
    expect(driver.preflightCommand({
      kind: 'MOVE', squadId: 'blue-infantry-primary-1', target: { x: Number.NaN, y: 0 },
    })).toBe('POSITION_NOT_LEGAL');
    expect(driver.preflightCommand({
      kind: 'ATTACK', squadId: 'blue-infantry-primary-1', targetSquadId: 'not-visible',
    })).toBe('TARGET_NOT_VISIBLE_OR_LEGAL');
    expect(driver.preflightCommand({ kind: 'HOLD', squadId: 'blue-infantry-primary-1' })).toBeNull();
  });
});

describe('G4.1 deterministic 15-run aggregation', () => {
  let aggregation: Readonly<G41PlayabilityAggregation>;

  beforeAll(() => {
    const comparisonMultiplier = TEST_ENV.G41_DAMAGE_MULTIPLIER
      ? Number(TEST_ENV.G41_DAMAGE_MULTIPLIER)
      : undefined;
    const comparisonCooldown = TEST_ENV.G41_BASE_COOLDOWN
      ? Number(TEST_ENV.G41_BASE_COOLDOWN)
      : undefined;
    aggregation = runG41PlayabilityAggregation(
      G41_PLAYTHROUGH_MATRIX,
      comparisonMultiplier === undefined && comparisonCooldown === undefined
        ? undefined
        : {
          combatDamageMultiplier: comparisonMultiplier,
          baseReinforcementCooldownSeconds: comparisonCooldown,
        },
    );
  }, 300_000);

  it('covers every route three times and crosses both approved Rally configurations', () => {
    expect(G41_PLAYTHROUGH_MATRIX).toHaveLength(15);
    expect(aggregation.sampleCount).toBe(15);
    for (const stats of Object.values(aggregation.byRoute)) expect(stats.sampleCount).toBe(3);
    for (const route of Object.keys(aggregation.byRoute)) {
      const runs = aggregation.runs.filter((record) => record.route === route);
      expect(new Set(runs.map((record) => record.rallyConfigId))).toEqual(new Set(['NORTH_WEST', 'EAST_SOUTH']));
    }
    expect(aggregation.runs.filter((record) => record.route === 'FEINT_SWITCH')).toHaveLength(3);
  });

  it('records the complete per-run product evidence contract', () => {
    for (const record of aggregation.runs) {
      expect(record).toEqual(expect.objectContaining({
        combatDuration: expect.any(Number),
        reason: expect.stringMatching(/CORE_SUCCESS|TIMEOUT/),
        finalScore: expect.any(Number),
        primaryRally: expect.any(String),
        secondaryRally: expect.any(String),
        secondaryCaptureOrder: expect.any(Array),
        attackerLosses: expect.any(Number),
        defenderLosses: expect.any(Number),
        reinforcementCount: expect.any(Number),
        aiReserveResponses: expect.any(Number),
        usedHold: expect.any(Boolean),
        usedRetreat: expect.any(Boolean),
        secondaryEffects: expect.any(Object),
      }));
      expect(record.commandCaptureStartedAt === null || Number.isFinite(record.commandCaptureStartedAt)).toBe(true);
      for (const objectiveId of ['BARRACKS', 'WORKSHOP', 'GRANARY'] as const) {
        const effect = record.secondaryEffects[objectiveId];
        expect(effect).toEqual(expect.objectContaining({
          objectiveId,
          activeSeconds: expect.any(Number),
        }));
        expect(effect.activatedAt === null || Number.isFinite(effect.activatedAt)).toBe(true);
        expect(effect.remainingCombatTimeAtActivation === null
          || Number.isFinite(effect.remainingCombatTimeAtActivation)).toBe(true);
      }
    }
  });

  it('eliminates rejected-command noise while retaining transparent filtered diagnostics', () => {
    expect(aggregation.rejectedPlayerCommandCount).toBe(0);
    expect(aggregation.runs.every((record) => record.rejectedPlayerCommands === 0)).toBe(true);
    expect(aggregation.filteredPlayerCommandCount).toBeGreaterThanOrEqual(0);
  });

  it('publishes P50/min/max, route, Rally, loss, reinforcement, and measured effect aggregates', () => {
    expect(aggregation.overall.duration).toEqual(expect.objectContaining({
      count: 15,
      minimum: expect.any(Number),
      maximum: expect.any(Number),
      p50: expect.any(Number),
      mean: expect.any(Number),
    }));
    expect(aggregation.byRally.NORTH_WEST.sampleCount + aggregation.byRally.EAST_SOUTH.sampleCount).toBe(15);
    expect(aggregation.secondaryEffects.BARRACKS).toEqual(expect.objectContaining({
      additionalCpSpent: expect.any(Object),
      cpBlockedAttemptCount: expect.any(Object),
      reinforcementWaitSeconds: expect.any(Object),
    }));
    expect(aggregation.secondaryEffects.WORKSHOP.cpRegenDenied).toEqual(expect.any(Object));
    expect(aggregation.secondaryEffects.GRANARY.additionalCooldownScheduled).toEqual(expect.any(Object));
  });

  it('is deterministic for stable input records', () => {
    const replay = buildG41PlayabilityAggregation(aggregation.runs);
    expect(replay).toEqual(aggregation);
    expect(aggregation.runs.map((record) => record.runId)).toEqual(G41_PLAYTHROUGH_MATRIX.map((plan) => plan.runId));
  });

  it('supports deterministic candidate aggregation evidence export for the report harness', () => {
    if (TEST_ENV.G41_WRITE_EVIDENCE === '1') {
      const directory = 'docs/reports/evidence/V1_G4_1_PLAYABILITY_PACING';
      mkdirSync(directory, { recursive: true });
      writeFileSync(
        `${directory}/G41_15_RUN_AGGREGATION.json`,
        `${JSON.stringify(aggregation, null, 2)}\n`,
        'utf8',
      );
    }
    if (TEST_ENV.G41_EMIT_EVIDENCE === '1') {
      console.log(`G41_AGGREGATION_EVIDENCE=${JSON.stringify(aggregation)}`);
    }
    expect(aggregation.sampleCount).toBe(15);
  });
});

function symmetricInfantryFixture(): ControlSimulationFixture {
  const maxHp = G1_ROLE_DEFINITIONS.infantry.maxHp;
  const create = (faction: 'BLUE' | 'RED', x: number): SquadState => ({
    squadId: `${faction.toLowerCase()}-infantry`,
    memberIds: [`${faction.toLowerCase()}-member`],
    faction,
    role: 'infantry',
    alive: true,
    hp: maxHp,
    maxHp,
    position: { x, y: 100 },
    order: 'IDLE',
    path: [],
    target: null,
    holdAnchor: null,
    rally: { x, y: 100 },
    cooldown: 0,
  });
  return {
    id: 'G41_SYMMETRIC_DAMAGE_FIXTURE',
    label: 'G4.1 symmetric damage test',
    fixedStepSeconds: 0.05,
    map: {
      bounds: { width: 300, height: 200 },
      playableArea: [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 200 }, { x: 0, y: 200 }],
      obstacles: [],
      gridSize: 10,
    },
    actors: [{ actorId: 'blue-test', faction: 'BLUE' }, { actorId: 'red-test', faction: 'RED' }],
    commandPointConfig: { BLUE: { initial: 5, max: 10 }, RED: { initial: 5, max: 10 } },
    initialSquads: [create('BLUE', 100), create('RED', 125)],
  };
}
