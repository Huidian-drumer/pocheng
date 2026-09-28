import b0ConfigJson from '../../../config/rules/NO328_BREAKTHROUGH_DEV_TEST_CONFIG_B0.json';
import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import { G4_PLAYABILITY_TIMING_CANDIDATE_A } from '../g4/G4FirstPlayableConfig';
import { resolveOrdinaryDamage } from '../g1/OrdinaryDamage';
import {
  BREAKTHROUGH_FIXED_STEP_SECONDS,
  type BreakthroughB0Config,
} from './types';

const infantry = G1_ROLE_DEFINITIONS.infantry;
const archer = G1_ROLE_DEFINITIONS.archer;
const ordinaryDamageMultiplier = G4_PLAYABILITY_TIMING_CANDIDATE_A.combatDamageMultiplier;
const towerDamage = resolveOrdinaryDamage(archer.baseDamage, ordinaryDamageMultiplier);

if (infantry.maxHp !== 240
  || archer.baseDamage !== 27
  || archer.attackRange !== 155
  || ordinaryDamageMultiplier !== 0.55) {
  throw new Error('NO328 Breakthrough B0 source values changed; explicitly re-expand and review DEV_TEST_CONFIG_B0.');
}

export const NO328_BREAKTHROUGH_B0: Readonly<BreakthroughB0Config> = deepFreeze(
  structuredClone(b0ConfigJson) as unknown as BreakthroughB0Config,
);

if (NO328_BREAKTHROUGH_B0.fixedStepSeconds !== BREAKTHROUGH_FIXED_STEP_SECONDS
  || NO328_BREAKTHROUGH_B0.tower.maxHp !== infantry.maxHp * 4
  || NO328_BREAKTHROUGH_B0.core.maxHp !== infantry.maxHp * 6
  || NO328_BREAKTHROUGH_B0.tower.range !== archer.attackRange * 1.15
  || Math.abs(NO328_BREAKTHROUGH_B0.tower.resolvedDamage - towerDamage.resolvedDamage) > 1e-9) {
  throw new Error('NO328 Breakthrough B0 expanded values no longer match their source formulas.');
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
