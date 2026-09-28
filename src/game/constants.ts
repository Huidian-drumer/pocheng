import { MAP_01_MOUNTAIN_PASS } from './maps/map01MountainPass';
import { MAP01_SCENARIOS } from './maps/map01Scenarios';
import type {
  BattlePhase, DefenseWeaponDefinition, DefenseWeaponType, FortificationDefinition, FortificationType,
  SiegeWeaponDefinition, SiegeWeaponType, UnitDefinition, UnitType,
} from './types';

export const CURRENT_MAP = MAP_01_MOUNTAIN_PASS;
export const CURRENT_SCENARIOS = MAP01_SCENARIOS;
export const WORLD_WIDTH = CURRENT_MAP.bounds.width;
export const WORLD_HEIGHT = CURRENT_MAP.bounds.height;
export const FIXED_STEP_SECONDS = 0.05;
export const COMMAND_REGEN_PER_SECOND = 0.5;
export const PHASE_INTRO_SECONDS = 1.35;
export const PHASE_RESULT_SECONDS = 2.4;
export const DEFENSE_PREPARATION_SECONDS = 25;
export const FOG_CELL_SIZE = 25;
export const OBJECTIVE_VISION_RADIUS = 150;
export const MUSTER_VISION_RADIUS = 165;
export const LAST_KNOWN_CONTACT_SECONDS = 3;
export const FORTIFICATION_LIMIT = 4;
// The frozen map is a layered siege, so each half needs enough real play time for
// rallying, lateral rerouting, siege escort and the counterattack loop.
export const PHASE_DURATION_SECONDS: Record<BattlePhase, number> = { attack: 600, defense: 600 };

export const TUNING_BASELINE = {
  strongpointCaptureSeconds: 9,
  strongpointHealingRate: 11,
  reinforcementCommandCost: 0.5,
  reinforcementInterval: 4,
  gateRepairSafetySeconds: 4,
  emergencyGateDamage: 170,
  emergencyGateLockSeconds: 7,
  repairCapLossPerCycle: 0.12,
} as const;

export const UNIT_DEFINITIONS: Record<UnitType, UnitDefinition> = {
  infantry: { type: 'infantry', label: '步兵', glyph: '步', cost: 2, maxHp: 240, maxMembers: 6, speed: 64, damage: 30, attackRange: 30, attackInterval: 0.8, radius: 12, visionRadius: 112, canUseWall: true },
  archer: { type: 'archer', label: '弓兵', glyph: '弓', cost: 3, maxHp: 170, maxMembers: 5, speed: 51, damage: 27, attackRange: 155, attackInterval: 1.05, radius: 11, visionRadius: 122, canUseWall: true },
  cavalry: { type: 'cavalry', label: '轻骑兵', glyph: '骑', cost: 3, maxHp: 280, maxMembers: 4, speed: 105, damage: 42, attackRange: 34, attackInterval: 0.95, radius: 14, visionRadius: 116, canUseWall: false },
  general: { type: 'general', label: '先锋将领', glyph: '将', cost: 4, maxHp: 540, maxMembers: 1, speed: 59, damage: 56, attackRange: 42, attackInterval: 0.9, radius: 17, visionRadius: 138, canUseWall: true },
};

export const SIEGE_DEFINITIONS: Record<SiegeWeaponType, SiegeWeaponDefinition> = {
  ram: { type: 'ram', label: '冲车', cost: 4, maxHp: 1200, speed: 34, damage: 105, attackInterval: 1.15, radius: 22, buildSeconds: 0 },
  ladder: { type: 'ladder', label: '攻城梯', cost: 3, maxHp: 650, speed: 42, damage: 0, attackInterval: 0, radius: 16, buildSeconds: 4 },
};

export const DEFENSE_WEAPON_DEFINITIONS: Record<DefenseWeaponType, DefenseWeaponDefinition> = {
  'heavy-ballista': { type: 'heavy-ballista', label: '重型弩炮', maxHp: 430, damage: 52, range: 230, attackInterval: 1.7 },
  'gatehouse-fire': { type: 'gatehouse-fire', label: '门楼重弩', maxHp: 520, damage: 62, range: 245, attackInterval: 1.8 },
  'light-ballista': { type: 'light-ballista', label: '轻型弩位', maxHp: 300, damage: 34, range: 205, attackInterval: 1.5 },
  rockfall: { type: 'rockfall', label: '落石/滚木', maxHp: 260, damage: 100, range: 82, attackInterval: 7 },
};

export const FORTIFICATION_DEFINITIONS: Record<FortificationType, FortificationDefinition> = {
  cover: { type: 'cover', label: '弓盾掩体', shortLabel: '掩体', glyph: '盾', maxHp: 300, radius: 29, blocksPath: false, protection: 0.25 },
  stakes: { type: 'stakes', label: '拒马桩', shortLabel: '拒马', glyph: '棘', maxHp: 240, radius: 30, blocksPath: false, slowMultiplier: 0.82, cavalrySlowMultiplier: 0.38 },
  barricade: { type: 'barricade', label: '路障', shortLabel: '路障', glyph: '障', maxHp: 360, radius: 34, blocksPath: true },
};

export function initialReserves(): Record<UnitType, number> {
  return { infantry: 30, archer: 25, cavalry: 16, general: 1 };
}
