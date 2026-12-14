import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import { computeCanonicalContentHash } from '../g2/MapGameplayDefinition';
import contractJson from '../../../config/maps/NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json';
import { ROAD_LIVE_MARCH_MODE_ID } from './types';
import { ROAD_LIVE_MARCH_COMBAT_BINDING } from './NO328OriginalRoadLiveMarchCombatConfig';

export const ROAD_LIVE_MARCH_RULES_BUILD_ID = 'NO328_ORIGINAL_ROAD_LIVE_MARCH_COMBAT_RULES_2026_10_10_V1' as const;
export const ROAD_LIVE_MARCH_BUNDLE_ID = 'no328-original-road-live-march-host' as const;

export const ROAD_LIVE_MARCH_RULES_BUILD_HASH = computeCanonicalContentHash({
  modeId: ROAD_LIVE_MARCH_MODE_ID,
  rulesBuildId: ROAD_LIVE_MARCH_RULES_BUILD_ID,
  contractId: contractJson.contractId,
  contractVersion: contractJson.contractVersion,
  contractHash: contractJson.contractHash,
  sharedUnitDefinitions: G1_ROLE_DEFINITIONS,
  combatBinding: ROAD_LIVE_MARCH_COMBAT_BINDING,
  contracts: {
    authority: 'CONTROL_SIMULATION_FIXED_50MS_V1',
    sortie: 'SINGLE_SHARED_EXIT_ATOMIC_OCCUPANCY_V1',
    routeMapping: { MAIN: 'BLUE', FLANK: 'YELLOW' },
    routeConsumption: 'INTERNAL_ORDERED_CORRIDOR_WAYPOINTS_V1',
    bridge: 'CONTIGUOUS_BRIDGE_GROUP_ATOMIC_MUTEX_V1',
    terminal: 'ROLE_AWARE_CORE_STRUCTURE_STATIONS_V1',
    localEngagement: 'ATTACK_THEN_RETURN_TO_FROZEN_ROUTE_V1',
    tower: 'B0_OPTIONAL_DEFENSE_NODE_NO_CORE_LOCK_V1',
    rally: 'ONE_USE_ALL_DEPLOYED_RESUME_OBJECTIVE_V1',
    ai: 'FOUR_HOLDING_DEFENDER_SQUADS_V1',
    damage: 'SHARED_ORDINARY_DAMAGE_B0_V1',
    result: 'CORE_DESTROYED_TIMEOUT_FORCE_EXHAUSTED_V1',
    presentationProtocol: 1,
  },
});
