import sideAssaultConfigJson from '../../../config/rules/NO328_SIDE_ASSAULT_DEV_CONFIG_S0.json';
import { NO328_BREAKTHROUGH_B0 } from '../breakthrough/BreakthroughB0Config';
import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import {
  SIDE_ASSAULT_FIXED_STEP_SECONDS,
  type SideAssaultConfig,
} from './types';

const config = structuredClone(sideAssaultConfigJson) as unknown as SideAssaultConfig;

if (config.fixedStepSeconds !== SIDE_ASSAULT_FIXED_STEP_SECONDS) {
  throw new Error('Side assault requires the shared fixed 50ms ControlSimulation step.');
}

if (config.sourceConfigId !== NO328_BREAKTHROUGH_B0.configId
  || config.preparationSeconds !== NO328_BREAKTHROUGH_B0.preparationSeconds
  || config.combatSeconds !== NO328_BREAKTHROUGH_B0.combatSeconds
  || config.ordinaryDamageMultiplier !== NO328_BREAKTHROUGH_B0.ordinaryDamageMultiplier
  || config.rallyUses !== NO328_BREAKTHROUGH_B0.rallyUses
  || config.pursuit.maxTicks !== NO328_BREAKTHROUGH_B0.pursuit.maxTicks
  || config.pursuit.maxDistanceFromOrigin !== NO328_BREAKTHROUGH_B0.pursuit.maxDistanceFromOrigin
  || config.defenderMinimumAssignmentTicks !== NO328_BREAKTHROUGH_B0.defenderMinimumAssignmentTicks
  || JSON.stringify(config.tower) !== JSON.stringify({
    maxHp: NO328_BREAKTHROUGH_B0.tower.maxHp,
    baseDamage: NO328_BREAKTHROUGH_B0.tower.baseDamage,
    resolvedDamage: NO328_BREAKTHROUGH_B0.tower.resolvedDamage,
    attackIntervalTicks: NO328_BREAKTHROUGH_B0.tower.attackIntervalTicks,
    range: NO328_BREAKTHROUGH_B0.tower.range,
    projectileFlightTicks: NO328_BREAKTHROUGH_B0.tower.projectileFlightTicks,
    singleTarget: NO328_BREAKTHROUGH_B0.tower.singleTarget,
  })
  || JSON.stringify(config.core) !== JSON.stringify(NO328_BREAKTHROUGH_B0.core)) {
  throw new Error('Side assault S0 must explicitly reuse the reviewed NO328 Breakthrough B0 numbers.');
}

for (const entry of config.roster) {
  if (!G1_ROLE_DEFINITIONS[entry.role]) throw new Error(`Unknown side assault roster role: ${entry.role}.`);
}

export const NO328_SIDE_ASSAULT_S0: Readonly<SideAssaultConfig> = deepFreeze(config);

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
