import { FORTIFICATION_DEFINITIONS, PHASE_DURATION_SECONDS, UNIT_DEFINITIONS } from '../game/constants';
import type { BattleViewState, FortificationType, HalfResult, SiegeWeaponType, UnitType } from '../game/types';

export class GameHud {
  private lastFeedbackId = -1;
  private lastPendingDeployment: UnitType | null = null;
  private readonly commandValue: HTMLElement;
  private readonly timeValue: HTMLElement;
  private readonly unitCount: HTMLElement;
  private readonly feedback: HTMLElement;
  private readonly interactionMode: HTMLElement;
  private readonly phaseTitle: HTMLElement;
  private readonly phaseObjective: HTMLElement;
  private readonly phaseIndex: HTMLElement;
  private readonly playerObjectivePanel: HTMLElement;
  private readonly enemyObjectivePanel: HTMLElement;
  private readonly playerObjectiveEyebrow: HTMLElement;
  private readonly enemyObjectiveEyebrow: HTMLElement;
  private readonly playerObjectiveName: HTMLElement;
  private readonly enemyObjectiveName: HTMLElement;
  private readonly playerFlagValue: HTMLElement;
  private readonly enemyFlagValue: HTMLElement;
  private readonly playerFlagMeter: HTMLElement;
  private readonly enemyFlagMeter: HTMLElement;
  private readonly commandSlots: HTMLElement[];
  private readonly phaseOverlay: HTMLElement;
  private readonly overlayTitle: HTMLElement;
  private readonly overlaySubtitle: HTMLElement;
  private readonly overlaySummary: HTMLElement;
  private readonly preparationBanner: HTMLElement;
  private readonly heroSlot: HTMLElement;
  private readonly heroStatus: HTMLElement;
  private readonly heroHpValue: HTMLElement;
  private readonly heroHpMeter: HTMLElement;
  private readonly fortificationTray: HTMLElement;
  private readonly fortificationCount: HTMLElement;
  private readonly fortificationCards: HTMLButtonElement[];
  private readonly siegeTray: HTMLElement;
  private readonly siegeCards: HTMLButtonElement[];
  private readonly gatePanel: HTMLElement;
  private readonly gateStatus: HTMLElement;
  private readonly gateHp: HTMLElement;
  private readonly gateButtons: HTMLButtonElement[];
  private readonly strongpointBadges: HTMLElement[];

  constructor(
    private readonly root: HTMLElement,
    private readonly cards: NodeListOf<HTMLButtonElement>,
  ) {
    this.commandValue = this.required('#command-value');
    this.timeValue = this.required('#time-value');
    this.unitCount = this.required('#unit-count');
    this.feedback = this.required('#feedback');
    this.interactionMode = this.required('#interaction-mode');
    this.phaseTitle = this.required('#phase-title');
    this.phaseObjective = this.required('#phase-objective');
    this.phaseIndex = this.required('#phase-index');
    this.playerObjectivePanel = this.required('#player-objective-panel');
    this.enemyObjectivePanel = this.required('#enemy-objective-panel');
    this.playerObjectiveEyebrow = this.required('#player-objective-eyebrow');
    this.enemyObjectiveEyebrow = this.required('#enemy-objective-eyebrow');
    this.playerObjectiveName = this.required('#player-objective-name');
    this.enemyObjectiveName = this.required('#enemy-objective-name');
    this.playerFlagValue = this.required('#player-flag-value');
    this.enemyFlagValue = this.required('#enemy-flag-value');
    this.playerFlagMeter = this.required('#player-flag-meter');
    this.enemyFlagMeter = this.required('#enemy-flag-meter');
    this.commandSlots = [...this.root.querySelectorAll<HTMLElement>('[data-command-slot]')];
    this.phaseOverlay = this.required('#phase-overlay');
    this.overlayTitle = this.required('#overlay-title');
    this.overlaySubtitle = this.required('#overlay-subtitle');
    this.overlaySummary = this.required('#overlay-summary');
    this.preparationBanner = this.required('#preparation-banner');
    this.heroSlot = this.required('#hero-slot-active');
    this.heroStatus = this.required('#hero-status');
    this.heroHpValue = this.required('#hero-hp-value');
    this.heroHpMeter = this.required('#hero-hp-meter');
    this.fortificationTray = this.required('#fortification-tray');
    this.fortificationCount = this.required('#fortification-count');
    this.fortificationCards = [...this.root.querySelectorAll<HTMLButtonElement>('[data-fortification-type]')];
    this.siegeTray = this.required('#siege-tray');
    this.siegeCards = [...this.root.querySelectorAll<HTMLButtonElement>('[data-siege-type]')];
    this.gatePanel = this.required('#gate-panel');
    this.gateStatus = this.required('#gate-status');
    this.gateHp = this.required('#gate-hp');
    this.gateButtons = [...this.root.querySelectorAll<HTMLButtonElement>('[data-gate-action]')];
    this.strongpointBadges = [...this.root.querySelectorAll<HTMLElement>('[data-strongpoint]')];
  }

  public render(state: Readonly<BattleViewState>): void {
    document.documentElement.dataset.phase = state.phase;
    this.root.dataset.phase = state.phase;
    this.root.dataset.status = state.status;

    this.renderPhase(state);
    this.renderObjective(state);
    this.renderCommand(state);
    this.renderGeneral(state);
    this.renderCards(state);
    this.renderFortifications(state);
    this.renderStrongpoints(state);
    this.renderGate(state);
    this.renderSiege(state);

    const playerCount = state.units.filter((unit) => unit.faction === 'player').length;
    this.unitCount.textContent = `我军 ${playerCount} · 可见敌军 ${state.visibleEnemyCount || '—'}`;

    if (state.feedback.id !== this.lastFeedbackId) {
      this.lastFeedbackId = state.feedback.id;
      this.feedback.textContent = state.feedback.message;
      this.feedback.className = `feedback ${state.feedback.tone}`;
    }

    const selected = state.units.find((unit) => unit.id === state.selectedUnitId);
    if (state.status === 'ended') {
      this.interactionMode.textContent = '本次攻防测试已结束';
    } else if (state.status === 'phase-ended') {
      this.interactionMode.textContent = '正在重建下一半场';
    } else if (state.status === 'preparation') {
      this.interactionMode.textContent = state.pendingFortification
        ? `构筑 ${FORTIFICATION_DEFINITIONS[state.pendingFortification].label}`
        : `布防准备 · ${Math.ceil(state.preparationRemaining)} 秒`;
    } else if (state.pendingSiege) {
      this.interactionMode.textContent = `部署 ${state.pendingSiege === 'ram' ? '冲车' : '攻城梯'}`;
    } else if (state.pendingDeployment) {
      this.interactionMode.textContent = `部署 ${UNIT_DEFINITIONS[state.pendingDeployment].label}`;
    } else if (selected) {
      this.interactionMode.textContent = `指挥 ${UNIT_DEFINITIONS[selected.type].label}`;
    } else {
      this.interactionMode.textContent = state.phase === 'attack' ? '选择部队，主动推进' : '选择部队，组织防线';
    }
  }

  private renderPhase(state: Readonly<BattleViewState>): void {
    const isAttack = state.phase === 'attack';
    this.phaseTitle.textContent = isAttack ? '进攻阶段' : '防守阶段';
    this.phaseObjective.textContent = isAttack ? '夺取据点、破门登墙并摧毁要塞核心' : '布防、控制城门并守住要塞核心';
    this.phaseIndex.textContent = isAttack ? '第一半场 · 我方进攻' : '第二半场 · 我方防守';

    if (state.status === 'preparation') {
      this.timeValue.textContent = `布防 ${this.formatTime(state.preparationRemaining)}`;
    } else if (state.status === 'phase-intro') {
      this.timeValue.textContent = '准备';
    } else if (state.status === 'phase-ended') {
      this.timeValue.textContent = '重整';
    } else if (state.status === 'ended') {
      this.timeValue.textContent = '结束';
    } else {
      this.timeValue.textContent = this.formatTime(Math.max(0, PHASE_DURATION_SECONDS[state.phase] - state.elapsed));
    }

    this.preparationBanner.classList.toggle('visible', state.status === 'preparation');
    this.preparationBanner.textContent = `布防准备 ${Math.ceil(state.preparationRemaining)} · 城墙驻军 / 城门 / 4座临时工事 · 倒计时后锁定`;

    const overlayVisible = ['phase-intro', 'phase-ended', 'ended'].includes(state.status);
    this.phaseOverlay.classList.toggle('visible', overlayVisible);
    this.phaseOverlay.classList.toggle('result', state.status === 'phase-ended' || state.status === 'ended');
    this.phaseOverlay.setAttribute('aria-hidden', String(!overlayVisible));

    if (state.status === 'phase-intro') {
      this.overlayTitle.textContent = isAttack ? '进攻阶段' : '防守阶段';
      this.overlaySubtitle.textContent = isAttack ? '你是进攻方' : '你是防守方';
      this.overlaySummary.textContent = isAttack ? '夺点 · 破门 · 登墙' : '布阵 · 控门 · 反击';
    } else if (state.status === 'phase-ended') {
      const attack = state.halfResults.find((result) => result.phase === 'attack');
      this.overlayTitle.textContent = '进攻阶段结束';
      this.overlaySubtitle.textContent = attack?.success ? '要塞核心已摧毁' : '进攻时间已结束';
      this.overlaySummary.textContent = '目标、单位、部署区、军令、场景装饰与 AI 状态正在全部重建';
    } else if (state.status === 'ended') {
      const attack = state.halfResults.find((result) => result.phase === 'attack');
      const defense = state.halfResults.find((result) => result.phase === 'defense');
      this.overlayTitle.textContent = '本次测试结束';
      this.overlaySubtitle.textContent = defense?.success ? '要塞核心守备成功' : '要塞核心已经失守';
      this.overlaySummary.textContent = `${this.resultLabel(attack)} · ${this.resultLabel(defense)} · 未启用正式计分`;
    }
  }

  private renderObjective(state: Readonly<BattleViewState>): void {
    const objective = state.objective;
    const hpText = `${Math.ceil(objective.hp)} / ${objective.maxHp}`;
    const hpWidth = `${(objective.hp / objective.maxHp) * 100}%`;
    const attack = state.phase === 'attack';

    this.playerObjectivePanel.classList.toggle('non-objective', attack);
    this.enemyObjectivePanel.classList.toggle('non-objective', !attack);

    this.playerObjectiveEyebrow.textContent = attack ? '出征入口 · 非战斗目标' : '唯一守备目标';
    this.playerObjectiveName.textContent = attack ? '进攻方大型主营地' : objective.label;
    this.playerFlagValue.textContent = attack ? '不可被攻击' : hpText;
    this.playerFlagMeter.style.width = attack ? '100%' : hpWidth;

    this.enemyObjectiveEyebrow.textContent = attack ? '唯一攻坚目标' : '敌军来源 · 无防守目标';
    this.enemyObjectiveName.textContent = attack ? objective.label : '进攻方集结入口';
    this.enemyFlagValue.textContent = attack ? hpText : '无需反攻';
    this.enemyFlagMeter.style.width = attack ? hpWidth : '100%';
  }

  private renderCommand(state: Readonly<BattleViewState>): void {
    const resource = state.resources.player;
    this.commandValue.textContent = `${resource.command.toFixed(1)} / ${resource.maxCommand}`;
    this.commandSlots.forEach((slot, index) => {
      const fill = Math.max(0, Math.min(1, resource.command - index));
      slot.style.setProperty('--slot-fill', `${fill * 100}%`);
      slot.classList.toggle('filled', fill >= 1);
      slot.classList.toggle('partial', fill > 0 && fill < 1);
      const requestedCost = state.pendingDeployment ? UNIT_DEFINITIONS[state.pendingDeployment].cost : 0;
      slot.classList.toggle('requested', index < requestedCost);
    });
  }

  private renderGeneral(state: Readonly<BattleViewState>): void {
    const general = state.roster.general;
    const unit = general.unitId ? state.units.find((candidate) => candidate.id === general.unitId) : undefined;
    const selected = Boolean(unit && unit.id === state.selectedUnitId);
    this.heroSlot.classList.toggle('deployed', general.status === 'deployed');
    this.heroSlot.classList.toggle('fallen', general.status === 'fallen');
    this.heroSlot.classList.toggle('selected', selected);

    if (general.status === 'reserve') {
      this.heroStatus.textContent = '待命 · 可部署';
      this.heroHpValue.textContent = '520';
      this.heroHpMeter.style.width = '100%';
    } else if (general.status === 'fallen') {
      this.heroStatus.textContent = '阵亡';
      this.heroHpValue.textContent = '0';
      this.heroHpMeter.style.width = '0%';
    } else {
      const hp = unit?.hp ?? 0;
      this.heroStatus.textContent = selected ? '已选中 · 技能锁定' : '已部署 · 技能锁定';
      this.heroHpValue.textContent = String(Math.ceil(hp));
      this.heroHpMeter.style.width = `${unit ? (unit.hp / unit.maxHp) * 100 : 0}%`;
    }
  }

  private renderCards(state: Readonly<BattleViewState>): void {
    const resource = state.resources.player;
    const canInteract = state.status === 'running' || (state.phase === 'defense' && state.status === 'preparation');
    const playedType = this.lastPendingDeployment && !state.pendingDeployment && state.feedback.tone === 'success'
      && state.feedback.message.includes('进入战场') ? this.lastPendingDeployment : null;

    this.cards.forEach((card) => {
      const type = card.dataset.unitType as UnitType;
      const definition = UNIT_DEFINITIONS[type];
      const generalUnavailable = type === 'general' && state.roster.general.status !== 'reserve';
      const lacksResource = resource.command + 1e-6 < definition.cost;
      const unavailable = !canInteract || lacksResource || generalUnavailable;
      card.classList.toggle('active', state.pendingDeployment === type);
      card.classList.toggle('is-unavailable', unavailable);
      card.disabled = unavailable;
      card.setAttribute('aria-disabled', String(unavailable));
      if (playedType === type) {
        card.classList.remove('played');
        window.requestAnimationFrame(() => card.classList.add('played'));
        window.setTimeout(() => card.classList.remove('played'), 260);
      }

      const reserve = card.querySelector<HTMLElement>('[data-card-reserve]');
      if (reserve) reserve.textContent = String(state.resources.player.reserves[type]);
      const stateLabel = card.querySelector<HTMLElement>('[data-card-state]');
      if (stateLabel) {
        stateLabel.textContent = !canInteract
          ? '阶段锁定'
          : generalUnavailable
            ? state.roster.general.status === 'fallen' ? '已阵亡' : '已部署'
            : lacksResource ? '军令不足' : '';
      }
    });
    this.lastPendingDeployment = state.pendingDeployment;
  }

  private renderFortifications(state: Readonly<BattleViewState>): void {
    const preparing = state.phase === 'defense' && (state.status === 'preparation' || (state.status === 'running' && state.strongpoints.some((point) => point.owner === 'player' && point.status === 'player-controlled')));
    const placed = state.fortifications.filter((fortification) => fortification.faction === 'player' && !fortification.preset).length;
    const atLimit = placed >= state.fortificationLimit;
    this.fortificationTray.classList.toggle('visible', preparing);
    this.fortificationTray.setAttribute('aria-hidden', String(!preparing));
    this.fortificationCount.textContent = `${placed} / ${state.fortificationLimit}`;

    this.fortificationCards.forEach((card) => {
      const type = card.dataset.fortificationType as FortificationType;
      const active = state.pendingFortification === type;
      const unavailable = !preparing || (atLimit && !active);
      card.classList.toggle('active', active);
      card.classList.toggle('is-unavailable', unavailable);
      card.disabled = unavailable;
      const stateLabel = card.querySelector<HTMLElement>('[data-fortification-state]');
      if (stateLabel) stateLabel.textContent = active ? '已选择' : atLimit ? '上限' : '';
    });
  }

  private renderStrongpoints(state: Readonly<BattleViewState>): void {
    this.strongpointBadges.forEach((badge) => {
      const point = state.strongpoints.find((item) => item.id === badge.dataset.strongpoint);
      if (!point) return;
      badge.className = point.status;
      badge.textContent = point.status === 'contested' ? `${point.id} ${Math.round(point.captureProgress / point.captureSeconds * 100)}%` : point.id;
      badge.title = `${point.label} · ${point.status}`;
    });
  }

  private renderGate(state: Readonly<BattleViewState>): void {
    const gate = state.gate;
    this.gatePanel.classList.toggle('visible', state.phase === 'defense');
    this.gateStatus.textContent = gate.status.toUpperCase();
    this.gateHp.textContent = `${Math.ceil(gate.hp)} / ${gate.maxHp}`;
    this.gateButtons.forEach((button) => {
      const action = button.dataset.gateAction;
      button.disabled = state.phase !== 'defense' || gate.status === 'destroyed'
        || (action === 'open' && !['closed', 'damaged'].includes(gate.status))
        || (action === 'close' && gate.status !== 'open')
        || (action === 'emergency-close' && !['open', 'opening'].includes(gate.status))
        || (action === 'repair' && !['closed', 'damaged'].includes(gate.status));
    });
  }

  private renderSiege(state: Readonly<BattleViewState>): void {
    const active = state.phase === 'attack' && state.status === 'running';
    this.siegeTray.classList.toggle('visible', active);
    this.siegeCards.forEach((card) => {
      const type = card.dataset.siegeType as SiegeWeaponType;
      const cost = type === 'ram' ? 4 : 3;
      card.disabled = !active || state.resources.player.command + 1e-6 < cost;
      card.classList.toggle('active', state.pendingSiege === type);
    });
  }

  private resultLabel(result: HalfResult | undefined): string {
    if (!result) return '阶段未完成';
    if (result.phase === 'attack') return result.success ? '进攻：破旗' : '进攻：未破旗';
    return result.success ? '防守：守住' : '防守：失守';
  }

  private formatTime(seconds: number): string {
    const total = Math.max(0, Math.ceil(seconds));
    const minutes = Math.floor(total / 60).toString().padStart(2, '0');
    const remainder = (total % 60).toString().padStart(2, '0');
    return `${minutes}:${remainder}`;
  }

  private required<T extends Element>(selector: string): T {
    const element = this.root.querySelector<T>(selector);
    if (!element) throw new Error(`Required HUD element not found: ${selector}`);
    return element;
  }
}
