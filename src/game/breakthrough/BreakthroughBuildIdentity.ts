import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import { computeCanonicalContentHash } from '../g2/MapGameplayDefinition';
import { NO328_BREAKTHROUGH_B0 } from './BreakthroughB0Config';
import { BREAKTHROUGH_MODE_ID } from './types';

export const BREAKTHROUGH_RULES_BUILD_ID = 'NO328_BREAKTHROUGH_RULES_BUILD_2026_09_28_R5_FRONTAGE_CAPACITY_FIX' as const;
export const BREAKTHROUGH_BUNDLE_ID = 'no328-breakthrough-gameplay-host' as const;

/**
 * Semantic rules identity. The explicit build id changes whenever rule code
 * changes; config and shared unit values make accidental authority drift fail
 * the expected-hash handshake even when the id was not updated.
 */
export const BREAKTHROUGH_RULES_BUILD_HASH = computeCanonicalContentHash({
  modeId: BREAKTHROUGH_MODE_ID,
  rulesBuildId: BREAKTHROUGH_RULES_BUILD_ID,
  config: NO328_BREAKTHROUGH_B0,
  sharedUnitDefinitions: G1_ROLE_DEFINITIONS,
  contracts: {
    ordinaryDamage: 'ORDINARY_DAMAGE_V1',
    visibility: 'SQUAD_VISIBILITY_RADIUS_WITH_BREAKTHROUGH_LOS_OPT_IN_V1',
    pursuitReturn: 'RETURNING_TO_TASK_V1',
    structureStationing: 'DETERMINISTIC_RESERVED_ROLE_AWARE_RANGE_LOS_WAIT_CLEARANCE_CAPACITY_V3',
    presentationProtocol: 1,
  },
});
