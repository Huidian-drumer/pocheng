import { G4_PLAYABILITY_TIMING_CANDIDATE_A } from './G4FirstPlayableConfig';

export type G42InteractionBenchmarkId =
  | 'PRIMARY_TO_BARRACKS'
  | 'SINGLE_ARCHER_TO_WORKSHOP'
  | 'PRIMARY_RETREAT'
  | 'DEFAULT_PREPARATION';

export interface G42ActionBreakdown {
  selectionActions: number;
  buttonActions: number;
  worldClicks: number;
  rallyPairActions: number;
  deploymentActions: number;
  startActions: number;
  semanticCoreActions: number;
  /** Literal pointer inputs in the existing prototype when mode/reset clicks are included. */
  literalPointerInputs: number;
}

export interface G42InteractionBenchmarkRecord {
  id: G42InteractionBenchmarkId;
  task: string;
  oldInteraction: Readonly<G42ActionBreakdown>;
  newInteraction: Readonly<G42ActionBreakdown>;
  targetMaximumNewCoreActions: number;
  passed: boolean;
}

export interface G42InteractionBenchmarkEvidence {
  schemaVersion: 1;
  task: 'V1_G4_2_INTERACTION_REBASE';
  actionCountDefinition: string;
  pacingCandidate: {
    status: 'FROZEN_UNCHANGED';
    preparationSeconds: number;
    combatSeconds: number;
    combatDamageMultiplier: number;
    baseReinforcementCooldownSeconds: number;
    secondaryModifiers: {
      reinforcementCpCostDelta: number;
      cpRegenMultiplier: number;
      reinforcementCooldownMultiplier: number;
    };
  };
  benchmarks: readonly Readonly<G42InteractionBenchmarkRecord>[];
  allBenchmarksPass: boolean;
}

const ACTION_COUNT_DEFINITION = 'One semantic core action is one deliberate player selection, explicit command button, world target click, Rally-pair choice, deployment assignment, or Start action. Camera movement is excluded.';

export function buildG42InteractionBenchmark(): Readonly<G42InteractionBenchmarkEvidence> {
  const benchmarks: G42InteractionBenchmarkRecord[] = [
    benchmark(
      'PRIMARY_TO_BARRACKS',
      'Order all three Primary squads to attack Barracks.',
      actions({ selectionActions: 3, buttonActions: 3, worldClicks: 3, literalPointerInputs: 11 }),
      actions({ selectionActions: 1, worldClicks: 1, literalPointerInputs: 2 }),
    ),
    benchmark(
      'SINGLE_ARCHER_TO_WORKSHOP',
      'Override the Primary Archer and send it to Workshop.',
      actions({ selectionActions: 1, buttonActions: 1, worldClicks: 1, literalPointerInputs: 4 }),
      actions({ selectionActions: 1, worldClicks: 1, literalPointerInputs: 2 }),
    ),
    benchmark(
      'PRIMARY_RETREAT',
      'Retreat all three Primary squads.',
      actions({ selectionActions: 3, buttonActions: 3, literalPointerInputs: 6 }),
      actions({ selectionActions: 1, buttonActions: 1, literalPointerInputs: 2 }),
    ),
    benchmark(
      'DEFAULT_PREPARATION',
      'Accept the default 3+3 groups and start the attack.',
      actions({ rallyPairActions: 1, deploymentActions: 6, startActions: 1, literalPointerInputs: 14 }),
      actions({ rallyPairActions: 1, startActions: 1, literalPointerInputs: 2 }),
    ),
  ];

  return deepFreeze({
    schemaVersion: 1 as const,
    task: 'V1_G4_2_INTERACTION_REBASE' as const,
    actionCountDefinition: ACTION_COUNT_DEFINITION,
    pacingCandidate: {
      status: 'FROZEN_UNCHANGED' as const,
      preparationSeconds: G4_PLAYABILITY_TIMING_CANDIDATE_A.preparationSeconds,
      combatSeconds: G4_PLAYABILITY_TIMING_CANDIDATE_A.combatSeconds,
      combatDamageMultiplier: G4_PLAYABILITY_TIMING_CANDIDATE_A.combatDamageMultiplier,
      baseReinforcementCooldownSeconds: G4_PLAYABILITY_TIMING_CANDIDATE_A.baseReinforcementCooldownSeconds,
      secondaryModifiers: { ...G4_PLAYABILITY_TIMING_CANDIDATE_A.secondaryModifiers },
    },
    benchmarks,
    allBenchmarksPass: benchmarks.every((entry) => entry.passed),
  });
}

function benchmark(
  id: G42InteractionBenchmarkId,
  task: string,
  oldInteraction: G42ActionBreakdown,
  newInteraction: G42ActionBreakdown,
): G42InteractionBenchmarkRecord {
  const targetMaximumNewCoreActions = 2;
  return {
    id,
    task,
    oldInteraction,
    newInteraction,
    targetMaximumNewCoreActions,
    passed: newInteraction.semanticCoreActions <= targetMaximumNewCoreActions,
  };
}

function actions(
  partial: Partial<Omit<G42ActionBreakdown, 'semanticCoreActions'>>,
): G42ActionBreakdown {
  const values = {
    selectionActions: partial.selectionActions ?? 0,
    buttonActions: partial.buttonActions ?? 0,
    worldClicks: partial.worldClicks ?? 0,
    rallyPairActions: partial.rallyPairActions ?? 0,
    deploymentActions: partial.deploymentActions ?? 0,
    startActions: partial.startActions ?? 0,
  };
  return {
    ...values,
    semanticCoreActions: Object.values(values).reduce((sum, value) => sum + value, 0),
    literalPointerInputs: partial.literalPointerInputs ?? Object.values(values).reduce((sum, value) => sum + value, 0),
  };
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
