import type { GameplayRole, SquadOrderKind } from '../game/g1/types';
import type { ObjectiveId, RallyId } from '../game/g2/types';

export const ROLE_COPY: Readonly<Record<GameplayRole, Readonly<{
  name: string;
  short: string;
  icon: string;
  hint: string;
}>>> = Object.freeze({
  infantry: Object.freeze({ name: '步兵', short: '步', icon: '⚔', hint: '均衡近战' }),
  spearman: Object.freeze({ name: '长枪兵', short: '枪', icon: '↟', hint: '长柄突击' }),
  archer: Object.freeze({ name: '弓兵', short: '弓', icon: '➳', hint: '远程支援' }),
  shield: Object.freeze({ name: '盾兵', short: '盾', icon: '⛨', hint: '坚守前线' }),
});

export const RALLY_COPY: Readonly<Record<RallyId, Readonly<{
  direction: string;
  zone: string;
}>>> = Object.freeze({
  NORTH_RALLY: Object.freeze({ direction: '北侧', zone: '北侧出兵区' }),
  EAST_RALLY: Object.freeze({ direction: '东侧', zone: '东侧出兵区' }),
  SOUTH_RALLY: Object.freeze({ direction: '南侧', zone: '南侧出兵区' }),
  WEST_RALLY: Object.freeze({ direction: '西侧', zone: '西侧出兵区' }),
});

export const OBJECTIVE_COPY: Readonly<Record<ObjectiveId, string>> = Object.freeze({
  COMMAND: '指挥所',
  BARRACKS: '兵营',
  WORKSHOP: '工坊',
  GRANARY: '粮仓',
});

export const ORDER_COPY: Readonly<Record<SquadOrderKind, string>> = Object.freeze({
  IDLE: '待命',
  MOVING: '推进中',
  ATTACKING: '交战中',
  HOLDING: '占领中',
  RETREATING: '撤离中',
  DEAD: '已损失',
});

export const PLAYER_COPY = Object.freeze({
  title: '村落攻防',
  objective: '占领村庄中心的指挥所，可先夺取兵营、工坊或粮仓削弱敌方防守。',
  attack: '我方进攻',
  defense: '敌方防守',
  combat: '战斗中',
  preparation: '战前准备',
  reserve: '待出战',
  muster: '集结',
  more: '更多',
  help: '玩法说明',
  restart: '重新开始',
  backToRts: '返回 RTS 操作版',
  cancelSelection: '取消选择',
  cancelMuster: '取消集结',
  noSelection: '先选择一种部队，再点击高亮出兵区。',
  deployPrompt: '点击任一高亮出兵区投放 1 支部队',
  musterPrompt: '选择一个尚未被我方控制的公开目标',
  worldPrompt: '部队将自动推进、交战并占领目标',
});

export function ownerCopy(owner: 'BLUE' | 'RED'): string {
  return owner === 'BLUE' ? '我方控制' : '敌方控制';
}

export function objectiveStatusCopy(
  owner: 'BLUE' | 'RED',
  contested: boolean,
  captureProgress: number,
  capturingFaction: 'BLUE' | 'RED' | null,
): string {
  if (contested) return `争夺中 ${Math.round(captureProgress * 100)}%`;
  if (captureProgress > 0 && capturingFaction) {
    return `${capturingFaction === 'BLUE' ? '我方' : '敌方'}占领 ${Math.round(captureProgress * 100)}%`;
  }
  return ownerCopy(owner);
}

export function formatBattleTime(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
