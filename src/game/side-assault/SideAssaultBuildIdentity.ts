import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import { computeCanonicalContentHash } from '../g2/MapGameplayDefinition';
import { NO328_SIDE_ASSAULT_S0 } from './SideAssaultConfig';
import { NO328_SIDE_ASSAULT_MAP } from './SideAssaultMap';
import { SIDE_ASSAULT_MODE_ID } from './types';

export const SIDE_ASSAULT_RULES_BUILD_ID = 'NO328_SIDE_ASSAULT_RULES_BUILD_2026_10_08_V1' as const;
export const SIDE_ASSAULT_BUNDLE_ID = 'no328-side-assault-gameplay-host' as const;

/**
 * Sibling-mode identity: it binds the mode, S0/B0-derived numbers, versioned
 * route graph and the shared G1 unit authority without changing Breakthrough.
 */
export const SIDE_ASSAULT_RULES_BUILD_HASH = computeCanonicalContentHash({
  modeId: SIDE_ASSAULT_MODE_ID,
  rulesBuildId: SIDE_ASSAULT_RULES_BUILD_ID,
  config: NO328_SIDE_ASSAULT_S0,
  routeMapHash: NO328_SIDE_ASSAULT_MAP.binding.contentHash,
  sharedUnitDefinitions: G1_ROLE_DEFINITIONS,
  contracts: {
    authority: 'CONTROL_SIMULATION_FIXED_50MS_V1',
    sortie: 'ROLE_ROUTE_CAMP_SORTIE_NO_WORLD_DEPLOYMENT_V1',
    routeConsumption: 'ORDERED_STAGE_CONNECTOR_AND_CROSS_CONNECTOR_V1',
    commandSet: ['ADVANCE', 'ATTACK_TOWER', 'RALLY', 'TURN', 'RETREAT'],
    coreAttackGate: 'CORE_ATTACK_ALLOWED_WHILE_TOWER_ACTIVE_V1',
    structureStationing: 'BREAKTHROUGH_R5_ROLE_AWARE_FRONTAGE_DERIVATIVE_V1',
    presentationProtocol: 1,
  },
});
