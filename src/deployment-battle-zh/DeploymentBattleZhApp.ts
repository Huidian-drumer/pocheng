import './deployment-battle-zh.css';
import { isGroundPointWalkable } from '../game/g1/groundNavigation';
import { G1_ROLE_DEFINITIONS } from '../game/g1/roleDefinitions';
import type { GameplayRole, Point } from '../game/g1/types';
import { FRONTIER_VILLAGE_MAP, pointDistance } from '../game/g2/FrontierVillageMap';
import type { ObjectiveId, ObjectiveObservationView, RallyId } from '../game/g2/types';
import {
  G3_DEFAULT_NORTH_WEST_CONFIG,
  G3_EAST_SOUTH_CONFIG,
  type G3FormalHalfConfig,
} from '../game/g3/G3DefenseConfig';
import type {
  DeploymentBattleActionReason,
  DeploymentBattleState,
} from '../game/g4/DeploymentBattleController';
import { DeploymentBattleSession } from '../game/g4/DeploymentBattleSession';
import {
  accumulateG42PointerMovement,
  classifyG42PointerRelease,
} from '../game/g4/G42InteractionController';
import type { G4HalfSnapshot } from '../game/g4/types';
import {
  DeploymentBattleZhRenderer,
  type DeploymentBattleInputMode,
} from './DeploymentBattleZhRenderer';
import {
  OBJECTIVE_COPY,
  PLAYER_COPY,
  RALLY_COPY,
  ROLE_COPY,
  formatBattleTime,
} from './zhCopy';

const FIXED_STEP_SECONDS = 0.05;
const FIXED_STEP_MS = FIXED_STEP_SECONDS * 1_000;
const MAX_FRAME_MS = 250;
const TOAST_DURATION_MS = 2_500;

const DIRECTION_CONFIGS: readonly Readonly<G3FormalHalfConfig>[] = Object.freeze([
  G3_DEFAULT_NORTH_WEST_CONFIG,
  Object.freeze({
    attackerFaction: 'BLUE', defenderFaction: 'RED',
    primaryRally: 'NORTH_RALLY', secondaryRally: 'EAST_RALLY',
  }),
  G3_EAST_SOUTH_CONFIG,
  Object.freeze({
    attackerFaction: 'BLUE', defenderFaction: 'RED',
    primaryRally: 'SOUTH_RALLY', secondaryRally: 'WEST_RALLY',
  }),
]);

const ROLE_ORDER: readonly GameplayRole[] = Object.freeze([
  'infantry', 'spearman', 'archer', 'shield',
]);

const DEPLOYMENT_SEARCH_OFFSETS: readonly Point[] = Object.freeze([
  { x: 0, y: 0 },
  { x: 0, y: -36 },
  { x: 31, y: -18 },
  { x: 31, y: 18 },
  { x: 0, y: 36 },
  { x: -31, y: 18 },
  { x: -31, y: -18 },
]);

export interface DeploymentBattleZhEvidenceState {
  readonly entryMode: 'DEPLOYMENT_BATTLE_ZH_PROTOTYPE';
  readonly canvas: Readonly<{ width: 1280; height: 720 }>;
  readonly phase: G4HalfSnapshot['phase'];
  readonly directionLabel: string;
  readonly interaction: Readonly<DeploymentBattleState>;
  readonly selectedSquadId: string | null;
  readonly helpOpen: boolean;
  readonly preparationVisible: boolean;
  readonly resultVisible: boolean;
  readonly real3dScene: 'NOT_CONNECTED';
}

export interface DeploymentBattleZhReadOnlyApi {
  getSnapshot(): Readonly<G4HalfSnapshot>;
  getObservation(): Readonly<ObjectiveObservationView>;
  getEvidenceState(): Readonly<DeploymentBattleZhEvidenceState>;
}

declare global {
  interface Window {
    __DEPLOYMENT_BATTLE_ZH__?: Readonly<DeploymentBattleZhReadOnlyApi>;
  }
}

export function startDeploymentBattleZhApp(host: HTMLElement): () => void {
  const app = new DeploymentBattleZhApp(host);
  app.start();
  return () => app.dispose();
}

class DeploymentBattleZhApp {
  private readonly page: HTMLElement;
  private readonly shell: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: DeploymentBattleZhRenderer;
  private readonly phaseLabel: HTMLElement;
  private readonly clock: HTMLTimeElement;
  private readonly cards = new Map<GameplayRole, HTMLButtonElement>();
  private readonly reserveValue: HTMLElement;
  private readonly statusTitle: HTMLElement;
  private readonly statusOutput: HTMLOutputElement;
  private readonly musterButton: HTMLButtonElement;
  private readonly musterCount: HTMLElement;
  private readonly cancelButton: HTMLButtonElement;
  private readonly moreButton: HTMLButtonElement;
  private readonly moreMenu: HTMLElement;
  private readonly preparationLayer: HTMLElement;
  private readonly directionValue: HTMLElement;
  private readonly helpLayer: HTMLElement;
  private readonly resultLayer: HTMLElement;
  private readonly resultTitle: HTMLElement;
  private readonly resultBody: HTMLElement;
  private readonly unitInfo: HTMLElement;
  private readonly toast: HTMLElement;
  private session!: DeploymentBattleSession;
  private directionIndex = 0;
  private selectedSquadId: string | null = null;
  private previewPoint: Point | null = null;
  private feedbackTarget: ObjectiveId | null = null;
  private lastMessage: string = PLAYER_COPY.worldPrompt;
  private toastUntil = 0;
  private helpOpen = false;
  private frameId: number | null = null;
  private lastFrameMs = 0;
  private accumulatorMs = 0;
  private pointerId: number | null = null;
  private pointerOrigin: Point = { x: 0, y: 0 };
  private pointerPeakTravel = 0;
  private previousInteractionMode: DeploymentBattleState['mode'] = 'NONE';

  public constructor(host: HTMLElement) {
    host.replaceChildren();
    document.documentElement.lang = 'zh-CN';
    document.title = '村落攻防 · 部署战斗原型';
    this.page = document.createElement('main');
    this.page.className = 'dbz-page';
    this.page.innerHTML = this.template();
    host.append(this.page);
    this.shell = this.required<HTMLElement>('[data-dbz-shell]');
    this.canvas = this.required<HTMLCanvasElement>('[data-dbz-canvas]');
    this.renderer = new DeploymentBattleZhRenderer(this.canvas);
    this.phaseLabel = this.required<HTMLElement>('[data-dbz-phase]');
    this.clock = this.required<HTMLTimeElement>('[data-dbz-clock]');
    this.reserveValue = this.required<HTMLElement>('[data-dbz-reserve]');
    this.statusTitle = this.required<HTMLElement>('[data-dbz-status-title]');
    this.statusOutput = this.required<HTMLOutputElement>('[data-dbz-status]');
    this.musterButton = this.required<HTMLButtonElement>('[data-dbz-muster]');
    this.musterCount = this.required<HTMLElement>('[data-dbz-muster-count]');
    this.cancelButton = this.required<HTMLButtonElement>('[data-dbz-cancel]');
    this.moreButton = this.required<HTMLButtonElement>('[data-dbz-more]');
    this.moreMenu = this.required<HTMLElement>('[data-dbz-more-menu]');
    this.preparationLayer = this.required<HTMLElement>('[data-dbz-preparation]');
    this.directionValue = this.required<HTMLElement>('[data-dbz-direction]');
    this.helpLayer = this.required<HTMLElement>('[data-dbz-help]');
    this.resultLayer = this.required<HTMLElement>('[data-dbz-result]');
    this.resultTitle = this.required<HTMLElement>('[data-dbz-result-title]');
    this.resultBody = this.required<HTMLElement>('[data-dbz-result-body]');
    this.unitInfo = this.required<HTMLElement>('[data-dbz-unit-info]');
    this.toast = this.required<HTMLElement>('[data-dbz-toast]');
    for (const role of ROLE_ORDER) {
      this.cards.set(role, this.required<HTMLButtonElement>(`[data-dbz-role="${role}"]`));
    }
    this.bindEvents();
    this.createMatch(false);
  }

  public start(): void {
    this.lastFrameMs = performance.now();
    this.frameId = requestAnimationFrame(this.frame);
    const api: DeploymentBattleZhReadOnlyApi = Object.freeze({
      getSnapshot: () => this.session.getSnapshot(),
      getObservation: () => this.session.getObservation(),
      getEvidenceState: () => this.getEvidenceState(),
    });
    window.__DEPLOYMENT_BATTLE_ZH__ = api;
  }

  public dispose(): void {
    if (this.frameId !== null) cancelAnimationFrame(this.frameId);
    this.frameId = null;
    if (window.__DEPLOYMENT_BATTLE_ZH__) delete window.__DEPLOYMENT_BATTLE_ZH__;
    this.page.remove();
  }

  private readonly frame = (nowMs: number): void => {
    const elapsed = Math.min(MAX_FRAME_MS, Math.max(0, nowMs - this.lastFrameMs));
    this.lastFrameMs = nowMs;
    if (!this.helpOpen) {
      this.accumulatorMs += elapsed;
      while (this.accumulatorMs + Number.EPSILON >= FIXED_STEP_MS) {
        this.session.step(FIXED_STEP_SECONDS);
        this.accumulatorMs -= FIXED_STEP_MS;
      }
    } else {
      this.accumulatorMs = 0;
    }
    this.refresh(nowMs);
    this.frameId = requestAnimationFrame(this.frame);
  };

  private createMatch(startImmediately: boolean): void {
    const config = DIRECTION_CONFIGS[this.directionIndex];
    this.session = new DeploymentBattleSession({
      config,
      timingProfile: 'PLAYABILITY_TIMING_CANDIDATE_A',
      aiEnabled: true,
    });
    this.selectedSquadId = null;
    this.previewPoint = null;
    this.feedbackTarget = null;
    this.lastMessage = startImmediately ? '新的进攻已开始。请选择部队投放。' : '选择进攻方向后开始。';
    this.toastUntil = 0;
    this.accumulatorMs = 0;
    this.previousInteractionMode = 'NONE';
    this.helpOpen = false;
    this.helpLayer.hidden = true;
    this.moreMenu.hidden = true;
    this.resultLayer.hidden = true;
    this.preparationLayer.hidden = startImmediately;
    if (startImmediately) this.session.startEarly();
    this.updateDirectionLabel();
    this.refresh(performance.now());
  }

  private bindEvents(): void {
    for (const [role, button] of this.cards) {
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        const result = this.session.selectDeploymentRole(role);
        if (result.accepted) {
          const selected = this.session.getInteractionState().selectedRole;
          this.lastMessage = selected
            ? `已选择${ROLE_COPY[role].name}，点击高亮出兵区投放。`
            : '已取消部队选择。';
        } else {
          this.showActionReason(result.reason);
        }
        this.previewPoint = null;
      });
    }

    this.musterButton.addEventListener('click', (event) => {
      event.stopPropagation();
      const state = this.session.getInteractionState();
      if (state.mode === 'RALLY_TARGET') {
        this.session.cancelInteraction();
        this.lastMessage = '已取消集结，次数没有消耗。';
        return;
      }
      const result = this.session.beginRallySelection();
      if (result.accepted) this.lastMessage = PLAYER_COPY.musterPrompt;
      else this.showActionReason(result.reason);
    });

    this.cancelButton.addEventListener('click', (event) => {
      event.stopPropagation();
      const before = this.session.getInteractionState().mode;
      const result = this.session.cancelInteraction();
      if (result.accepted) {
        this.lastMessage = before === 'RALLY_TARGET'
          ? '已取消集结，次数没有消耗。'
          : '已取消部队选择。';
        this.previewPoint = null;
      }
    });

    this.moreButton.addEventListener('click', (event) => {
      event.stopPropagation();
      this.moreMenu.hidden = !this.moreMenu.hidden;
    });
    this.required<HTMLButtonElement>('[data-dbz-help-open]').addEventListener('click', () => this.openHelp());
    this.required<HTMLButtonElement>('[data-dbz-help-prep]').addEventListener('click', () => this.openHelp());
    this.required<HTMLButtonElement>('[data-dbz-help-close]').addEventListener('click', () => this.closeHelp());
    this.page.querySelectorAll<HTMLButtonElement>('[data-dbz-restart]').forEach((button) => {
      button.addEventListener('click', () => this.createMatch(false));
    });
    this.required<HTMLButtonElement>('[data-dbz-return-rts]').addEventListener('click', () => {
      window.location.assign(window.location.pathname);
    });
    this.required<HTMLButtonElement>('[data-dbz-start]').addEventListener('click', () => {
      if (this.session.startEarly()) {
        this.preparationLayer.hidden = true;
        this.lastMessage = '进攻开始。请选择部队并点击高亮出兵区。';
        this.showToast('进攻开始');
      }
    });
    this.required<HTMLButtonElement>('[data-dbz-cycle]').addEventListener('click', () => {
      this.directionIndex = (this.directionIndex + 1) % DIRECTION_CONFIGS.length;
      this.createMatch(false);
      this.showToast('已更换进攻方向');
    });
    this.required<HTMLButtonElement>('[data-dbz-play-again]').addEventListener('click', () => this.createMatch(true));
    this.required<HTMLButtonElement>('[data-dbz-back-preparation]').addEventListener('click', () => this.createMatch(false));

    this.canvas.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    this.canvas.addEventListener('pointermove', (event) => this.onPointerMove(event));
    this.canvas.addEventListener('pointerup', (event) => this.onPointerUp(event));
    this.canvas.addEventListener('pointercancel', () => this.clearPointer());
    this.shell.addEventListener('pointerdown', (event) => {
      if (event.target !== this.canvas) this.moreMenu.hidden = true;
    });
  }

  private onPointerDown(event: PointerEvent): void {
    if (this.helpOpen || this.session.getSnapshot().phase === 'RESULT') return;
    this.pointerId = event.pointerId;
    this.pointerOrigin = { x: event.clientX, y: event.clientY };
    this.pointerPeakTravel = 0;
    this.canvas.setPointerCapture(event.pointerId);
  }

  private onPointerMove(event: PointerEvent): void {
    const state = this.session.getInteractionState();
    if (state.mode === 'DEPLOY' && state.selectedRole) {
      const rallyId = this.renderer.hitTestActiveRally(this.session.getSnapshot(), event.clientX, event.clientY);
      const desired = this.renderer.clientToWorld(event.clientX, event.clientY);
      this.previewPoint = rallyId ? this.findAvailableDeploymentPoint(rallyId, desired, state.selectedRole) : desired;
    } else {
      this.previewPoint = null;
    }
    if (this.pointerId !== event.pointerId) return;
    this.pointerPeakTravel = accumulateG42PointerMovement(
      this.pointerPeakTravel,
      this.pointerOrigin,
      { x: event.clientX, y: event.clientY },
    );
  }

  private onPointerUp(event: PointerEvent): void {
    if (this.pointerId !== event.pointerId) return;
    const release = classifyG42PointerRelease(this.pointerPeakTravel, false);
    this.clearPointer();
    if (release !== 'WORLD_TAP' || this.helpOpen || this.session.getSnapshot().phase !== 'COMBAT') return;
    const state = this.session.getInteractionState();
    if (state.mode === 'DEPLOY' && state.selectedRole) {
      const rallyId = this.renderer.hitTestActiveRally(this.session.getSnapshot(), event.clientX, event.clientY);
      if (!rallyId) {
        this.showToast('只能在高亮出兵区投放，待出战数量未变化');
        return;
      }
      const desired = this.renderer.clientToWorld(event.clientX, event.clientY);
      const position = this.findAvailableDeploymentPoint(rallyId, desired, state.selectedRole);
      if (!position) {
        this.showToast('该出兵区暂时没有可用位置');
        return;
      }
      const result = this.session.deploySelectedAt(rallyId, position);
      if (result.accepted && result.squadId && result.targetObjectiveId) {
        this.selectedSquadId = result.squadId;
        this.feedbackTarget = result.targetObjectiveId;
        this.lastMessage = `${ROLE_COPY[state.selectedRole].name}已出战，自动前往${OBJECTIVE_COPY[result.targetObjectiveId]}。`;
        this.showToast('投放成功');
      } else {
        this.showDeployFailure(result.authorityReasonCode);
      }
      return;
    }
    if (state.mode === 'RALLY_TARGET') {
      const objectiveId = this.renderer.hitTestObjective(
        this.session.getObservation(), event.clientX, event.clientY,
      );
      if (!objectiveId) {
        this.showToast('请选择一个高亮目标，集结次数未消耗');
        return;
      }
      const result = this.session.chooseRallyTarget(objectiveId);
      if (result.accepted || result.pendingSquadCount > 0) {
        this.feedbackTarget = objectiveId;
        this.lastMessage = `正在集结至${OBJECTIVE_COPY[objectiveId]}。`;
        this.showToast('集结指令已发出');
      } else {
        this.showActionReason(result.reason);
      }
      return;
    }
    const ownSquadId = this.renderer.hitTestOwnSquad(
      this.session.getObservation(), event.clientX, event.clientY,
    );
    this.selectedSquadId = ownSquadId;
    if (!ownSquadId) {
      this.unitInfo.hidden = true;
      this.lastMessage = PLAYER_COPY.worldPrompt;
    }
  }

  private clearPointer(): void {
    if (this.pointerId !== null && this.canvas.hasPointerCapture(this.pointerId)) {
      this.canvas.releasePointerCapture(this.pointerId);
    }
    this.pointerId = null;
    this.pointerPeakTravel = 0;
  }

  private findAvailableDeploymentPoint(
    rallyId: RallyId,
    desired: Readonly<Point>,
    role: GameplayRole,
  ): Point | null {
    const zone = FRONTIER_VILLAGE_MAP.rallies[rallyId].deploymentZone;
    const candidates = [
      { x: desired.x, y: desired.y },
      ...DEPLOYMENT_SEARCH_OFFSETS.slice(1).map((offset) => ({
        x: zone.center.x + offset.x,
        y: zone.center.y + offset.y,
      })),
      { ...zone.center },
    ];
    const observation = this.session.getObservation();
    const definition = G1_ROLE_DEFINITIONS[role];
    return candidates.find((candidate) => {
      if (pointDistance(candidate, zone.center) > zone.radius) return false;
      if (!isGroundPointWalkable(FRONTIER_VILLAGE_MAP.groundNavigation, candidate, definition.radius)) return false;
      return observation.squads.every((squad) => !squad.alive
        || pointDistance(candidate, squad.position)
          >= definition.radius + G1_ROLE_DEFINITIONS[squad.role].radius + 4);
    }) ?? null;
  }

  private refresh(nowMs: number): void {
    const snapshot = this.session.getSnapshot();
    const observation = this.session.getObservation();
    const state = this.session.getInteractionState();
    if (this.previousInteractionMode === 'RALLY_PENDING'
      && state.mode === 'RALLY_TARGET'
      && state.lastReason === 'COMMAND_REJECTED') {
      this.lastMessage = '全部部队未能接收集结指令，次数没有消耗。';
      this.showToast(this.lastMessage);
    }
    this.previousInteractionMode = state.mode;
    if (this.selectedSquadId && !observation.squads.some((squad) =>
      squad.squadId === this.selectedSquadId && squad.alive)) {
      this.selectedSquadId = null;
    }
    if (state.rallyRemaining === 0 && this.lastMessage.startsWith('正在集结')) {
      this.lastMessage = '集结已生效，本局集结次数已用完。';
    }
    this.renderer.render({
      snapshot,
      observation,
      mode: this.rendererMode(state),
      selectedSquadId: this.selectedSquadId,
      previewPoint: this.previewPoint,
      feedbackTarget: this.feedbackTarget,
      nowMs,
    });
    this.canvas.dataset.mode = state.mode === 'DEPLOY' ? 'deploy'
      : state.mode === 'RALLY_TARGET' || state.mode === 'RALLY_PENDING' ? 'muster' : 'none';
    const phaseCopy = snapshot.phase === 'PREPARATION'
      ? PLAYER_COPY.preparation : snapshot.phase === 'COMBAT' ? PLAYER_COPY.combat : '本场结束';
    this.phaseLabel.textContent = `占领指挥所 · ${phaseCopy}`;
    this.clock.textContent = formatBattleTime(snapshot.phase === 'PREPARATION'
      ? snapshot.remainingPreparationTime : snapshot.remainingCombatTime);
    this.clock.dateTime = `PT${Math.ceil(snapshot.phase === 'PREPARATION'
      ? snapshot.remainingPreparationTime : snapshot.remainingCombatTime)}S`;
    this.preparationLayer.hidden = snapshot.phase !== 'PREPARATION';
    this.reserveValue.textContent = `${state.reserveCount} 队`;
    this.updateCards(state, snapshot.phase);
    this.updateStatus(state, observation);
    this.updateUnitInfo(observation);
    this.musterCount.textContent = `本局剩余 ${state.rallyRemaining} 次`;
    this.musterButton.disabled = snapshot.phase !== 'COMBAT'
      || state.rallyRemaining === 0
      || state.deployedAliveCount === 0
      || state.mode === 'RALLY_PENDING';
    this.musterButton.dataset.active = String(state.mode === 'RALLY_TARGET' || state.mode === 'RALLY_PENDING');
    this.musterButton.querySelector('span')!.textContent = state.mode === 'RALLY_TARGET'
      ? PLAYER_COPY.cancelMuster : PLAYER_COPY.muster;
    this.cancelButton.hidden = state.mode !== 'DEPLOY';
    if (nowMs >= this.toastUntil) this.toast.hidden = true;
    if (snapshot.phase === 'RESULT') this.showResult(snapshot);
  }

  private updateCards(state: Readonly<DeploymentBattleState>, phase: G4HalfSnapshot['phase']): void {
    for (const roleState of state.roles) {
      const button = this.cards.get(roleState.role)!;
      button.disabled = phase !== 'COMBAT' || roleState.remaining <= 0;
      button.dataset.exhausted = String(roleState.remaining <= 0);
      button.dataset.selected = String(state.mode === 'DEPLOY' && state.selectedRole === roleState.role);
      button.setAttribute('aria-pressed', button.dataset.selected);
      button.querySelector<HTMLElement>('[data-count]')!.textContent = `剩余 ${roleState.remaining} 队`;
    }
  }

  private updateStatus(
    state: Readonly<DeploymentBattleState>,
    observation: Readonly<ObjectiveObservationView>,
  ): void {
    if (state.mode === 'DEPLOY' && state.selectedRole) {
      const targets = state.activeRallies.map((rallyId) =>
        `${RALLY_COPY[rallyId].direction}→${OBJECTIVE_COPY[this.session.previewObjectiveForRally(rallyId)]}`);
      this.statusTitle.textContent = `已选择：${ROLE_COPY[state.selectedRole].name}`;
      this.statusOutput.textContent = `预计前往：${targets.join(' · ')}`;
      return;
    }
    if (state.mode === 'RALLY_TARGET' || state.mode === 'RALLY_PENDING') {
      this.statusTitle.textContent = state.mode === 'RALLY_PENDING' ? '集结确认中' : '选择集结目标';
      this.statusOutput.textContent = state.mode === 'RALLY_PENDING'
        ? '等待部队接收指令。' : PLAYER_COPY.musterPrompt;
      return;
    }
    const selected = observation.squads.find((squad) => squad.squadId === this.selectedSquadId);
    if (selected) {
      this.statusTitle.textContent = `${ROLE_COPY[selected.role].name} · ${Math.ceil(selected.hp)} / ${selected.maxHp}`;
      this.statusOutput.textContent = `当前状态：${selected.order === 'DEAD' ? '已损失' : this.orderLabel(selected.order)}`;
      return;
    }
    this.statusTitle.textContent = state.reserveCount > 0 ? PLAYER_COPY.noSelection : '全部部队均已出战';
    this.statusOutput.textContent = this.lastMessage;
  }

  private updateUnitInfo(observation: Readonly<ObjectiveObservationView>): void {
    const squad = observation.squads.find((entry) => entry.squadId === this.selectedSquadId && entry.alive);
    if (!squad) {
      this.unitInfo.hidden = true;
      return;
    }
    this.unitInfo.hidden = false;
    this.unitInfo.innerHTML = `<strong>${ROLE_COPY[squad.role].name}</strong><span>生命 ${Math.ceil(squad.hp)} / ${squad.maxHp} · ${this.orderLabel(squad.order)}</span>`;
  }

  private rendererMode(state: Readonly<DeploymentBattleState>): DeploymentBattleInputMode {
    if (state.mode === 'DEPLOY' && state.selectedRole) return { kind: 'DEPLOY', role: state.selectedRole };
    if (state.mode === 'RALLY_TARGET' || state.mode === 'RALLY_PENDING') return { kind: 'MUSTER' };
    return { kind: 'NONE' };
  }

  private showResult(snapshot: Readonly<G4HalfSnapshot>): void {
    const result = snapshot.result;
    if (!result) return;
    const success = result.reason === 'CORE_SUCCESS';
    const controlled = snapshot.runtime.objectives.filter((entry) => entry.owner === 'BLUE').length;
    this.resultTitle.textContent = success ? '进攻成功' : '进攻时间结束';
    this.resultBody.innerHTML = `
      <p>${success ? '我方已占领村庄中央的指挥所。' : '当前仅完成进攻半场，防守半场不在本原型范围内。'}</p>
      <div class="dbz-result-summary">
        <div><small>我方得分</small><b>${result.attackerScore}</b></div>
         <div><small>战斗用时</small><b>${formatBattleTime(result.elapsedCombatTime)}</b></div>
        <div><small>已控制目标</small><b>${controlled} / 4</b></div>
        <div><small>部队损失</small><b>${result.attackerLosses}</b></div>
      </div>`;
    this.resultLayer.hidden = false;
  }

  private updateDirectionLabel(): void {
    const config = DIRECTION_CONFIGS[this.directionIndex];
    this.directionValue.textContent = `${RALLY_COPY[config.primaryRally].direction} + ${RALLY_COPY[config.secondaryRally].direction}`;
  }

  private openHelp(): void {
    this.helpOpen = true;
    this.helpLayer.hidden = false;
    this.moreMenu.hidden = true;
  }

  private closeHelp(): void {
    this.helpOpen = false;
    this.helpLayer.hidden = true;
    this.lastFrameMs = performance.now();
  }

  private showActionReason(reason: DeploymentBattleActionReason): void {
    const copy: Readonly<Record<DeploymentBattleActionReason, string>> = {
      OK: '操作成功',
      NOT_COMBAT: '进攻开始后才能执行此操作',
      ROLE_EXHAUSTED: '这种部队已全部出战',
      NO_ROLE_SELECTED: '请先选择一种部队',
      INACTIVE_RALLY: '该方向本场不可用',
      NO_DEPLOYED_SQUADS: '当前没有可集结的在场部队',
      RALLY_ALREADY_USED: '本局集结次数已用完',
      RALLY_PENDING: '正在等待部队接收集结指令',
      OBJECTIVE_NOT_PUBLIC: '该目标当前不可选择',
      OBJECTIVE_ALREADY_CONTROLLED: '该目标已由我方控制，集结次数未消耗',
      COMMAND_REJECTED: '部队未能接收指令，次数未消耗',
    };
    this.showToast(copy[reason]);
  }

  private showDeployFailure(authorityReason: string | null): void {
    const message = authorityReason === 'POSITION_BLOCKED'
      ? '该位置太拥挤，请点击出兵区内另一处'
      : authorityReason === 'OUTSIDE_DEPLOYMENT_ZONE' || authorityReason === 'INACTIVE_RALLY'
        ? '只能在高亮出兵区投放，待出战数量未变化'
        : authorityReason === 'DUPLICATE_COMMAND' || authorityReason === 'SQUAD_UNAVAILABLE'
          ? '这支部队已经出战'
          : '当前位置无法投放，待出战数量未变化';
    this.showToast(message);
  }

  private showToast(message: string): void {
    this.toast.textContent = message;
    this.toast.hidden = false;
    this.toastUntil = performance.now() + TOAST_DURATION_MS;
  }

  private orderLabel(order: string): string {
    const labels: Record<string, string> = {
      IDLE: '待命', MOVING: '推进中', ATTACKING: '交战中', HOLDING: '占领中',
      RETREATING: '撤离中', DEAD: '已损失',
    };
    return labels[order] ?? '执行中';
  }

  private getEvidenceState(): Readonly<DeploymentBattleZhEvidenceState> {
    return Object.freeze({
      entryMode: 'DEPLOYMENT_BATTLE_ZH_PROTOTYPE',
      canvas: Object.freeze({ width: 1280, height: 720 }),
      phase: this.session.getSnapshot().phase,
      directionLabel: this.directionValue.textContent ?? '',
      interaction: this.session.getInteractionState(),
      selectedSquadId: this.selectedSquadId,
      helpOpen: this.helpOpen,
      preparationVisible: !this.preparationLayer.hidden,
      resultVisible: !this.resultLayer.hidden,
      real3dScene: 'NOT_CONNECTED',
    });
  }

  private required<T extends Element>(selector: string): T {
    const element = this.page.querySelector<T>(selector);
    if (!element) throw new Error(`缺少界面元素：${selector}`);
    return element;
  }

  private template(): string {
    const cards = ROLE_ORDER.map((role) => {
      const copy = ROLE_COPY[role];
      return `<button class="dbz-card" type="button" data-dbz-role="${role}" data-selected="false" aria-pressed="false">
        <span class="dbz-card-icon" aria-hidden="true">${copy.short}</span>
        <strong>${copy.name}</strong>
        <small data-count>剩余 0 队</small>
      </button>`;
    }).join('');
    return `<section class="dbz-shell" data-dbz-shell aria-label="村落攻防部署战斗原型">
      <canvas class="dbz-canvas" data-dbz-canvas width="1280" height="720" aria-label="前线村落战场"></canvas>
      <header class="dbz-topbar" aria-label="战斗状态">
        <div class="dbz-faction"><span class="dbz-faction-mark" aria-hidden="true">⚔</span><div><strong>${PLAYER_COPY.attack}</strong><small>占领村庄中央的指挥所</small></div></div>
         <div class="dbz-clock"><span data-dbz-phase>占领指挥所 · ${PLAYER_COPY.preparation}</span><time data-dbz-clock>00:15</time></div>
        <div class="dbz-faction enemy"><div><strong>${PLAYER_COPY.defense}</strong><small>红色为当前可见的敌方部队</small></div><span class="dbz-faction-mark" aria-hidden="true">⛨</span></div>
      </header>
      <aside class="dbz-unit-info" data-dbz-unit-info hidden></aside>
      <output class="dbz-toast" data-dbz-toast hidden></output>
      <footer class="dbz-bottom">
        <section class="dbz-deployment" aria-label="出战部队">
           <div class="dbz-deployment-head"><span>出战部队</span><b>${PLAYER_COPY.reserve}：<span data-dbz-reserve>6 队</span></b></div>
          <div class="dbz-cards">${cards}</div>
        </section>
        <section class="dbz-status-card" aria-live="polite"><strong data-dbz-status-title>${PLAYER_COPY.noSelection}</strong><output data-dbz-status>${PLAYER_COPY.worldPrompt}</output></section>
        <button class="dbz-button dbz-muster" type="button" data-dbz-muster data-active="false"><span>${PLAYER_COPY.muster}</span><small data-dbz-muster-count>本局剩余 1 次</small></button>
        <div class="dbz-more-wrap">
          <button class="dbz-button" type="button" data-dbz-cancel hidden>${PLAYER_COPY.cancelSelection}</button>
          <button class="dbz-button" type="button" data-dbz-more>${PLAYER_COPY.more}</button>
          <div class="dbz-more-menu" data-dbz-more-menu hidden>
            <button type="button" data-dbz-help-open>${PLAYER_COPY.help}</button>
            <button type="button" data-dbz-restart>${PLAYER_COPY.restart}</button>
            <button type="button" data-dbz-return-rts>返回原操作版</button>
          </div>
        </div>
      </footer>
      <section class="dbz-preparation" data-dbz-preparation>
        <article class="dbz-modal">
          <span class="dbz-modal-eyebrow">${PLAYER_COPY.preparation}</span>
          <h1>${PLAYER_COPY.title}</h1>
          <p>${PLAYER_COPY.objective}</p>
          <div class="dbz-direction">当前进攻方向：<span data-dbz-direction>北侧 + 西侧</span></div>
          <div class="dbz-modal-actions">
            <button class="dbz-button primary" type="button" data-dbz-start>开始进攻</button>
            <button class="dbz-button" type="button" data-dbz-cycle>更换方向</button>
            <button class="dbz-button" type="button" data-dbz-help-prep>${PLAYER_COPY.help}</button>
          </div>
        </article>
      </section>
      <section class="dbz-help" data-dbz-help hidden>
        <article class="dbz-modal">
          <span class="dbz-modal-eyebrow">${PLAYER_COPY.help}</span><h2>三步发起进攻</h2>
          <div class="dbz-help-steps">
             <div class="dbz-help-step"><b>1</b><span>选择兵种，点击高亮区域出兵。</span></div>
             <div class="dbz-help-step"><b>2</b><span>部队会自动推进、交战和占领。</span></div>
             <div class="dbz-help-step"><b>3</b><span>保留后备兵力，关键时刻使用集结。</span></div>
          </div>
          <div class="dbz-modal-actions two"><button class="dbz-button primary" type="button" data-dbz-help-close>知道了</button><button class="dbz-button" type="button" data-dbz-restart>${PLAYER_COPY.restart}</button></div>
        </article>
      </section>
      <section class="dbz-result" data-dbz-result hidden>
        <article class="dbz-modal">
          <span class="dbz-modal-eyebrow">进攻半场结果</span><h2 data-dbz-result-title>本场结束</h2>
          <div data-dbz-result-body></div>
          <div class="dbz-modal-actions two"><button class="dbz-button primary" type="button" data-dbz-play-again>再来一局</button><button class="dbz-button" type="button" data-dbz-back-preparation>返回准备</button></div>
        </article>
      </section>
    </section>`;
  }
}
