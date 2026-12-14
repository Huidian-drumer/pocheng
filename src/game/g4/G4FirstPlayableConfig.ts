import type { FrontierVillageSnapshot, ObjectiveId } from '../g2/types';
import type { G4HalfEndReason, G4TimingProfile, G4TimingProfileId } from './types';

const LEGACY_SECONDARY_MODIFIERS = Object.freeze({
  reinforcementCpCostDelta: 1,
  cpRegenMultiplier: 0.8,
  reinforcementCooldownMultiplier: 1.5,
});

export const G4_PLAYABILITY_TIMING_CANDIDATE_A: Readonly<G4TimingProfile> = Object.freeze({
  id: 'PLAYABILITY_TIMING_CANDIDATE_A',
  tuningStatus: 'PRODUCT_TEST_CANDIDATE',
  preparationSeconds: 15,
  combatSeconds: 150,
  releaseRecordEligible: false,
  combatDamageMultiplier: 0.55,
  baseReinforcementCooldownSeconds: 10,
  secondaryModifiers: Object.freeze({
    reinforcementCpCostDelta: 2,
    cpRegenMultiplier: 0.6,
    reinforcementCooldownMultiplier: 2,
  }),
});

export const G4_LEGACY_REFERENCE_TIMING: Readonly<G4TimingProfile> = Object.freeze({
  id: 'LEGACY_REFERENCE',
  tuningStatus: 'LEGACY_REFERENCE',
  preparationSeconds: 30,
  combatSeconds: 420,
  releaseRecordEligible: true,
  combatDamageMultiplier: 1,
  baseReinforcementCooldownSeconds: 12,
  secondaryModifiers: LEGACY_SECONDARY_MODIFIERS,
});

/** @deprecated Historical compatibility alias; use G4_LEGACY_REFERENCE_TIMING. */
export const G4_RELEASE_TIMING: Readonly<G4TimingProfile> = Object.freeze({
  id: 'RELEASE',
  tuningStatus: 'LEGACY_REFERENCE',
  preparationSeconds: 30,
  combatSeconds: 420,
  releaseRecordEligible: true,
  combatDamageMultiplier: 1,
  baseReinforcementCooldownSeconds: 12,
  secondaryModifiers: LEGACY_SECONDARY_MODIFIERS,
});

export const G4_DEV_FAST_MATCH_TIMING: Readonly<G4TimingProfile> = Object.freeze({
  id: 'DEV_FAST_MATCH',
  tuningStatus: 'DEV_FAST_VALIDATION',
  preparationSeconds: 5,
  combatSeconds: 180,
  releaseRecordEligible: false,
  combatDamageMultiplier: 1,
  baseReinforcementCooldownSeconds: 12,
  secondaryModifiers: LEGACY_SECONDARY_MODIFIERS,
});

export const G4_TIMING_PROFILES: Readonly<Record<G4TimingProfileId, Readonly<G4TimingProfile>>> = Object.freeze({
  PLAYABILITY_TIMING_CANDIDATE_A: G4_PLAYABILITY_TIMING_CANDIDATE_A,
  LEGACY_REFERENCE: G4_LEGACY_REFERENCE_TIMING,
  RELEASE: G4_RELEASE_TIMING,
  DEV_FAST_MATCH: G4_DEV_FAST_MATCH_TIMING,
});

export function getG4TimingProfile(id: G4TimingProfileId): Readonly<G4TimingProfile> {
  return G4_TIMING_PROFILES[id];
}

export function calculateG4Score(
  reason: G4HalfEndReason,
  snapshot: Readonly<FrontierVillageSnapshot>,
  elapsedCombatTime: number,
  totalCombatTime: number,
): { attackerScore: number; defenderScore: number } {
  let attackerScore: number;
  if (reason === 'CORE_SUCCESS') {
    const remaining = Math.max(0, totalCombatTime - elapsedCombatTime);
    attackerScore = 800 + Math.floor((200 * remaining) / totalCombatTime);
    attackerScore = Math.max(800, Math.min(1_000, attackerScore));
  } else {
    const attacker = snapshot.config.attackerFaction;
    const secondaryCount = snapshot.objectives.filter((objective) =>
      objective.kind === 'SECONDARY' && objective.owner === attacker).length;
    const command = snapshot.objectives.find((objective) => objective.id === 'COMMAND');
    const commandProgress = command?.capturingFaction === attacker ? command.captureProgress : 0;
    attackerScore = Math.min(700, secondaryCount * 100 + Math.floor(400 * commandProgress + 1e-9));
  }
  return { attackerScore, defenderScore: 1_000 - attackerScore };
}

export function objectiveOwner(
  snapshot: Readonly<FrontierVillageSnapshot>,
  id: ObjectiveId,
): 'BLUE' | 'RED' {
  return snapshot.objectives.find((objective) => objective.id === id)?.owner ?? 'RED';
}

