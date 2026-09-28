import type { GameplayRole } from './types';

export const DEV_BALANCE_PLACEHOLDER = 'DEV_BALANCE_PLACEHOLDER' as const;

export type TargetClass = 'GROUND_SQUAD';
export type MovementClass = 'GROUND';

export interface GameplayRoleDefinition {
  role: GameplayRole;
  label: string;
  maxHp: number;
  maxMembers: number;
  moveSpeed: number;
  attackRange: number;
  attackInterval: number;
  baseDamage: number;
  radius: number;
  targetClass: TargetClass;
  movementClass: MovementClass;
  balanceStatus: typeof DEV_BALANCE_PLACEHOLDER;
}

/** Every numeric value in this table is a G1 fixture value, not final balance. */
export const G1_ROLE_DEFINITIONS: Readonly<Record<GameplayRole, GameplayRoleDefinition>> = {
  infantry: {
    role: 'infantry', label: 'Infantry', maxHp: 240, maxMembers: 6, moveSpeed: 64,
    attackRange: 30, attackInterval: 0.8, baseDamage: 30, radius: 12,
    targetClass: 'GROUND_SQUAD', movementClass: 'GROUND', balanceStatus: DEV_BALANCE_PLACEHOLDER,
  },
  spearman: {
    role: 'spearman', label: 'Spearman', maxHp: 210, maxMembers: 6, moveSpeed: 60,
    attackRange: 44, attackInterval: 0.95, baseDamage: 32, radius: 12,
    targetClass: 'GROUND_SQUAD', movementClass: 'GROUND', balanceStatus: DEV_BALANCE_PLACEHOLDER,
  },
  archer: {
    role: 'archer', label: 'Archer', maxHp: 170, maxMembers: 5, moveSpeed: 51,
    attackRange: 155, attackInterval: 1.05, baseDamage: 27, radius: 11,
    targetClass: 'GROUND_SQUAD', movementClass: 'GROUND', balanceStatus: DEV_BALANCE_PLACEHOLDER,
  },
  shield: {
    role: 'shield', label: 'Shield', maxHp: 330, maxMembers: 5, moveSpeed: 48,
    attackRange: 27, attackInterval: 1, baseDamage: 22, radius: 13,
    targetClass: 'GROUND_SQUAD', movementClass: 'GROUND', balanceStatus: DEV_BALANCE_PLACEHOLDER,
  },
};

export const G1_ACTIVE_ROLES: readonly GameplayRole[] = [
  'infantry',
  'spearman',
  'archer',
  'shield',
];
