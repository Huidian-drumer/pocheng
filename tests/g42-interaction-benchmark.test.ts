// @ts-expect-error The application intentionally omits Node typings; Vitest executes this evidence-only branch in Node.
import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildG42InteractionBenchmark } from '../src/game/g4/G42InteractionBenchmark';

const TEST_ENV = (globalThis as typeof globalThis & {
  process?: { env?: Record<string, string | undefined> };
}).process?.env ?? {};

describe('G4.2 Interaction Benchmark', () => {
  const evidence = buildG42InteractionBenchmark();

  it('contains the four authorized interaction tasks with internally consistent action counts', () => {
    expect(evidence.benchmarks.map((entry) => entry.id)).toEqual([
      'PRIMARY_TO_BARRACKS',
      'SINGLE_ARCHER_TO_WORKSHOP',
      'PRIMARY_RETREAT',
      'DEFAULT_PREPARATION',
    ]);
    for (const benchmark of evidence.benchmarks) {
      for (const side of [benchmark.oldInteraction, benchmark.newInteraction]) {
        expect(side.semanticCoreActions).toBe(
          side.selectionActions
          + side.buttonActions
          + side.worldClicks
          + side.rallyPairActions
          + side.deploymentActions
          + side.startActions,
        );
        expect(side.literalPointerInputs).toBeGreaterThanOrEqual(side.semanticCoreActions);
      }
    }
  });

  it('meets every <=2 action Interaction V2 target while retaining the auditable Before counts', () => {
    const byId = Object.fromEntries(evidence.benchmarks.map((entry) => [entry.id, entry]));
    expect(byId.PRIMARY_TO_BARRACKS.oldInteraction.semanticCoreActions).toBe(9);
    expect(byId.PRIMARY_TO_BARRACKS.newInteraction.semanticCoreActions).toBe(2);
    expect(byId.SINGLE_ARCHER_TO_WORKSHOP.newInteraction.semanticCoreActions).toBe(2);
    expect(byId.PRIMARY_RETREAT.newInteraction.semanticCoreActions).toBe(2);
    expect(byId.DEFAULT_PREPARATION.oldInteraction.semanticCoreActions).toBe(8);
    expect(byId.DEFAULT_PREPARATION.newInteraction.semanticCoreActions).toBe(2);
    expect(evidence.benchmarks.every((entry) => entry.passed)).toBe(true);
    expect(evidence.allBenchmarksPass).toBe(true);
  });

  it('records the unchanged G4.1 Product Test Candidate and is deterministic/deep-frozen', () => {
    expect(evidence.pacingCandidate).toEqual({
      status: 'FROZEN_UNCHANGED',
      preparationSeconds: 15,
      combatSeconds: 150,
      combatDamageMultiplier: 0.55,
      baseReinforcementCooldownSeconds: 10,
      secondaryModifiers: {
        reinforcementCpCostDelta: 2,
        cpRegenMultiplier: 0.6,
        reinforcementCooldownMultiplier: 2,
      },
    });
    expect(buildG42InteractionBenchmark()).toEqual(evidence);
    expect(Object.isFrozen(evidence)).toBe(true);
    expect(Object.isFrozen(evidence.benchmarks)).toBe(true);
    expect(Object.isFrozen(evidence.benchmarks[0]!.newInteraction)).toBe(true);
  });

  it('writes deterministic benchmark evidence for the report harness when explicitly requested', () => {
    if (TEST_ENV.G42_WRITE_EVIDENCE === '1') {
      const directory = 'docs/reports/evidence/V1_G4_2_INTERACTION_REBASE';
      mkdirSync(directory, { recursive: true });
      writeFileSync(
        `${directory}/G42_INTERACTION_BENCHMARK.json`,
        `${JSON.stringify(evidence, null, 2)}\n`,
        'utf8',
      );
    }
    expect(evidence.benchmarks).toHaveLength(4);
  });
});
