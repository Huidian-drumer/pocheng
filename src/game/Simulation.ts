import {
  COMMAND_REGEN_PER_SECOND, CURRENT_MAP, CURRENT_SCENARIOS, DEFENSE_PREPARATION_SECONDS,
  DEFENSE_WEAPON_DEFINITIONS, FORTIFICATION_DEFINITIONS, FORTIFICATION_LIMIT, initialReserves,
  PHASE_DURATION_SECONDS, PHASE_INTRO_SECONDS, PHASE_RESULT_SECONDS, SIEGE_DEFINITIONS,
  TUNING_BASELINE, UNIT_DEFINITIONS, WORLD_HEIGHT, WORLD_WIDTH,
} from './constants';
import {
  findPath, hasLineOfSight, isPointInDeploymentZone, isPointOnWall, isPointWalkable,
  type NavigationTopology,
} from './navigation';
import { createVisibilityState, isPositionVisible, updateVisibility } from './VisibilitySystem';
import type {
  BattlePhase, BattleState, BattleViewState, DefenseWeaponState, Faction, FeedbackState,
  FortificationState, FortificationType, GameCommand, GateStatus, HalfResult, NavigationWaypoint,
  ObjectiveState, ObservationView, Point, SiegeWeaponState, SiegeWeaponType, SimulationEvent,
  StrongpointState, UnitLayer, UnitState, UnitType, WallSegmentState,
} from './types';

type DamageTarget =
  | { kind: 'unit'; entity: UnitState }
  | { kind: 'fortification'; entity: FortificationState }
  | { kind: 'siege'; entity: SiegeWeaponState }
  | { kind: 'defense-weapon'; entity: DefenseWeaponState }
  | { kind: 'gate'; entity: BattleState['gate'] }
  | { kind: 'wall'; entity: WallSegmentState; position: Point }
  | { kind: 'objective'; entity: ObjectiveState };

export class Simulation {
  private state: BattleState;
  private readonly commandQueue: GameCommand[] = [];
  private readonly events: SimulationEvent[] = [];
  private unitSequence = 0;
  private fortificationSequence = 0;
  private siegeSequence = 0;
  private feedbackSequence = 0;
  private sessionSequence = 0;
  private matchSequence = 1;

  constructor() { this.state = this.createHalfState('attack', []); }
  public enqueue(command: GameCommand): void { this.commandQueue.push(command); }
  public getState(): Readonly<BattleState> { return this.state; }

  public step(dt: number): void {
    const restarted = this.processCommands();
    if (restarted || this.state.status === 'ended') return;
    if (this.state.status === 'phase-intro') {
      this.state.introRemaining = Math.max(0, this.state.introRemaining - dt);
      if (this.state.introRemaining === 0) {
        this.state.status = this.state.phase === 'defense' ? 'preparation' : 'running';
        this.setFeedback('info', this.state.phase === 'attack'
          ? '攻城开始：先夺取 A，再从 B/C/D 组织登墙与破门。'
          : `布防准备：城墙驻军、城门和最多 ${FORTIFICATION_LIMIT} 座临时工事均可调整。`);
      }
      this.refreshVisibility(); return;
    }
    if (this.state.status === 'phase-ended') {
      this.state.transitionRemaining = Math.max(0, this.state.transitionRemaining - dt);
      if (this.state.transitionRemaining === 0) {
        const completed = [...this.state.halfResults]; this.events.length = 0;
        this.state = this.createHalfState('defense', completed);
      }
      return;
    }

    if (this.state.status === 'preparation') {
      this.state.preparationRemaining = Math.max(0, this.state.preparationRemaining - dt);
      this.regenerateCommand(dt); this.updateUnits(dt); this.updateGate(dt); this.removeDestroyedEntities();
      if (this.state.preparationRemaining === 0) {
        this.lockPlayerFortifications(); this.state.pendingFortification = null; this.state.fortificationPreview = null;
        this.state.status = 'running'; this.setFeedback('info', '阵地锁定，敌军攻城波次开始。');
      }
      this.refreshVisibility(); return;
    }

    this.state.elapsed += dt;
    this.regenerateCommand(dt);
    this.updateStrongpoints(dt);
    this.updateGate(dt);
    this.updateSiegeWeapons(dt);
    this.updateDefenseWeapons(dt);
    this.updateUnits(dt);
    this.updateLogistics(dt);
    this.removeDestroyedEntities();
    this.resolvePhaseEnd();
    this.refreshVisibility();
  }

  public getPlayerView(): Readonly<BattleViewState> {
    const visibility = this.state.visibility.player;
    const units = this.state.units.filter((unit) => unit.faction === 'player' || isPositionVisible(visibility, unit.position))
      .map((unit) => unit.faction === 'player' ? unit : this.sanitizeObservedUnit(unit));
    const fortifications = this.state.fortifications
      .filter((fortification) => fortification.faction === 'player' || fortification.discoveredBy.player)
      .map((fortification) => {
        const visible = fortification.faction === 'player' || isPositionVisible(visibility, fortification.position);
        return { ...fortification, hp: visible ? fortification.hp : null, visibility: fortification.faction === 'player' ? 'owned' as const : visible ? 'visible' as const : 'known' as const };
      });
    const siegeWeapons = this.state.siegeWeapons.filter((weapon) => weapon.faction === 'player' || isPositionVisible(visibility, weapon.position));
    const defenseWeapons = this.state.defenseWeapons.filter((weapon) => weapon.faction === 'player' || isPositionVisible(visibility, weapon.position));
    const { resources, visibility: _v, units: _u, fortifications: _f, siegeWeapons: _s, defenseWeapons: _d, ...rest } = this.state;
    return { ...rest, units, fortifications, siegeWeapons, defenseWeapons, resources: { player: resources.player }, visibility, visibleEnemyCount: units.filter((unit) => unit.faction === 'enemy').length };
  }

  public getObservation(faction: Faction): Readonly<ObservationView> {
    const visibility = this.state.visibility[faction]; const enemy: Faction = faction === 'player' ? 'enemy' : 'player';
    return {
      sessionId: this.state.sessionId, phase: this.state.phase, status: this.state.status, elapsed: this.state.elapsed,
      ownFaction: faction, ownCommand: this.state.resources[faction].command,
      ownUnits: this.state.units.filter((unit) => unit.faction === faction),
      visibleEnemies: this.state.units.filter((unit) => unit.faction === enemy && isPositionVisible(visibility, unit.position)).map((unit) => this.sanitizeObservedUnit(unit)),
      visibleEnemyFortifications: this.state.fortifications.filter((item) => item.faction === enemy && isPositionVisible(visibility, item.position)),
      strongpoints: this.state.strongpoints.map((point) => ({ ...point })), gate: { ...this.state.gate },
      siegeWeapons: this.state.siegeWeapons.filter((weapon) => weapon.faction === faction || isPositionVisible(visibility, weapon.position)).map((weapon) => ({ ...weapon, path: [] })),
      objective: { ...this.state.objective },
    };
  }

  public drainEvents(observer: Faction | null = null): SimulationEvent[] {
    const drained = this.events.splice(0, this.events.length); if (!observer) return drained;
    const visibility = this.state.visibility[observer];
    return drained.filter((event) => event.kind === 'battle-ended' || event.kind === 'phase-ended' || event.faction === observer
      || ('position' in event ? isPositionVisible(visibility, event.position) : isPositionVisible(visibility, event.source) || isPositionVisible(visibility, event.target)));
  }

  private createHalfState(phase: BattlePhase, halfResults: HalfResult[]): BattleState {
    this.sessionSequence += 1; this.unitSequence = 0; this.fortificationSequence = 0; this.siegeSequence = 0;
    const scenario = CURRENT_SCENARIOS[phase];
    const fortifications = scenario.presetFortifications.map((preset) => {
      const definition = FORTIFICATION_DEFINITIONS[preset.type];
      return { id: preset.id, faction: preset.faction, type: preset.type, hp: definition.maxHp, maxHp: definition.maxHp,
        position: { ...preset.position }, rotation: preset.rotation ?? 0, locked: true, preset: true,
        discoveredBy: { player: preset.faction === 'player', enemy: preset.faction === 'enemy' } } satisfies FortificationState;
    });
    const strongpoints: StrongpointState[] = CURRENT_MAP.strongpoints.map((point) => {
      const owner = scenario.initialStrongpointOwners[point.id];
      return { ...point, position: { ...point.position }, owner, status: owner ? `${owner}-controlled` : 'neutral', captureProgress: 0 };
    });
    const gateOwner: Faction = phase === 'attack' ? 'enemy' : 'player';
    const wallSegments: WallSegmentState[] = CURRENT_MAP.wallSegments.map((segment) => ({ id: segment.id, label: segment.label, hp: segment.maxHp, maxHp: segment.maxHp, breachable: segment.breachable, destroyed: false }));
    const defenseWeapons: DefenseWeaponState[] = scenario.defenseWeapons.map((placement) => {
      const definition = DEFENSE_WEAPON_DEFINITIONS[placement.type];
      return { id: placement.id, faction: placement.faction, type: placement.type, label: placement.label, position: { ...placement.position }, layer: placement.layer,
        hp: definition.maxHp, maxHp: definition.maxHp, attackCooldown: 0, charges: placement.charges ?? 99, maxCharges: placement.charges ?? 99, priority: placement.priority };
    });
    const state: BattleState = {
      mapId: CURRENT_MAP.id, scenarioId: scenario.id, matchId: this.matchSequence, sessionId: this.sessionSequence,
      phase, playerRole: scenario.playerRole, enemyRole: scenario.enemyRole, status: 'phase-intro', winner: null,
      elapsed: 0, introRemaining: PHASE_INTRO_SECONDS, preparationRemaining: phase === 'defense' ? DEFENSE_PREPARATION_SECONDS : 0,
      transitionRemaining: 0, halfResults, units: [], fortifications, strongpoints,
      gate: { id: CURRENT_MAP.gate.id, owner: gateOwner, position: { ...CURRENT_MAP.gate.position }, status: 'closed', hp: CURRENT_MAP.gate.maxHp,
        maxHp: CURRENT_MAP.gate.maxHp, repairCap: CURRENT_MAP.gate.maxHp, transitionProgress: 0, emergencyLockRemaining: 0, lastDamagedAt: -99, repairCount: 0 },
      wallSegments, siegeWeapons: [], defenseWeapons, objective: this.createObjective(phase),
      resources: {
        player: { command: 5, maxCommand: 10, reserves: initialReserves() },
        enemy: { command: 7, maxCommand: 10, reserves: initialReserves() },
      },
      selectedUnitId: null, pendingDeployment: null, pendingSiege: null, pendingFortification: null,
      fortificationPreview: null, fortificationLimit: FORTIFICATION_LIMIT,
      visibility: { player: createVisibilityState(), enemy: createVisibilityState() },
      roster: { general: { status: 'reserve', unitId: null } },
      feedback: this.feedback('info', phase === 'attack' ? '镜头位于大型进攻主营地：夺取前沿据点并攻破要塞。' : '全新防守半场已重建：布置城墙、城门与外围防线。'),
    };
    this.state = state;
    for (const initial of scenario.initialUnits) this.spawnInitialUnit(initial.faction, initial.type, initial.position, initial.layer);
    updateVisibility(state, 'player'); updateVisibility(state, 'enemy'); return state;
  }

  private createObjective(phase: BattlePhase): ObjectiveState { const source = CURRENT_SCENARIOS[phase].objective; return { ...source, position: { ...source.position }, hp: source.maxHp }; }
  private feedback(tone: FeedbackState['tone'], message: string): FeedbackState { this.feedbackSequence += 1; return { id: this.feedbackSequence, tone, message }; }
  private setFeedback(tone: FeedbackState['tone'], message: string): void { this.state.feedback = this.feedback(tone, message); }

  private processCommands(): boolean {
    while (this.commandQueue.length > 0) {
      const command = this.commandQueue.shift(); if (!command) continue;
      if (command.kind === 'restart') { this.commandQueue.length = 0; this.events.length = 0; this.matchSequence += 1; this.state = this.createHalfState('attack', []); return true; }
      if (command.kind === 'cancel-interaction') { this.clearPending(); this.setFeedback('info', '已取消当前战术选择。'); continue; }
      if (command.kind === 'clear-fortification-preview') { this.state.fortificationPreview = null; continue; }
      if (this.state.status === 'ended' || this.state.status === 'phase-ended') continue;
      switch (command.kind) {
        case 'choose-deployment': this.chooseDeployment(command.unitType); break;
        case 'choose-siege': this.chooseSiege(command.siegeType); break;
        case 'choose-fortification': this.chooseFortification(command.fortificationType); break;
        case 'preview-fortification': this.previewFortification(command.position); break;
        case 'remove-fortification': this.removePlayerFortification(command.fortificationId); break;
        case 'map-click': this.handlePlayerMapClick(command.position); break;
        case 'deploy-unit': this.deploy(command.faction, command.unitType, command.position, command.layer); break;
        case 'deploy-siege': this.deploySiege(command.faction, command.siegeType, command.siteId); break;
        case 'move-unit': this.moveUnit(command.faction, command.unitId, command.destination, command.layer); break;
        case 'gate-control': this.controlGate(command.action); break;
      }
    }
    return false;
  }

  private canPlayerInteract(): boolean { return this.state.status === 'running' || (this.state.phase === 'defense' && this.state.status === 'preparation'); }
  private chooseDeployment(type: UnitType): void {
    if (!this.canPlayerInteract()) return this.setFeedback('info', '阶段转场中，请稍候。');
    if (type === 'general' && this.state.roster.general.status !== 'reserve') return this.setFeedback('error', '将领本半场已投入或阵亡。');
    this.state.pendingDeployment = this.state.pendingDeployment === type ? null : type; this.state.pendingSiege = null; this.state.pendingFortification = null;
    this.setFeedback('info', this.state.pendingDeployment ? `已选择${UNIT_DEFINITIONS[type].label}，请点击合法部署区。` : '已取消部署选择。');
  }
  private chooseSiege(type: SiegeWeaponType): void {
    if (this.state.phase !== 'attack' || this.state.status !== 'running') return this.setFeedback('error', '玩家攻城器械仅在进攻半场可部署。');
    this.state.pendingSiege = this.state.pendingSiege === type ? null : type; this.state.pendingDeployment = null; this.state.pendingFortification = null;
    this.setFeedback('info', this.state.pendingSiege ? (type === 'ram' ? '选择 C 中央阵地或主城门方向部署冲车。' : '请选择西/东公开登墙点架设攻城梯。') : '已取消器械部署。');
  }
  private chooseFortification(type: FortificationType): void {
    if (!this.canBuildFortifications()) return this.setFeedback('error', '工事只能在防守准备期或已重新控制的前沿据点构筑。');
    if (this.playerFortificationCount() >= this.state.fortificationLimit) return this.setFeedback('error', `工事上限为 ${this.state.fortificationLimit}。`);
    this.state.pendingFortification = this.state.pendingFortification === type ? null : type; this.state.pendingDeployment = null; this.state.pendingSiege = null;
    this.setFeedback('info', this.state.pendingFortification ? `已选择${FORTIFICATION_DEFINITIONS[type].label}。` : '已取消工事选择。');
  }
  private previewFortification(position: Point): void { if (!this.state.pendingFortification) return; const reason = this.validateFortificationPlacement(this.state.pendingFortification, position); this.state.fortificationPreview = { position: { ...position }, legal: reason === null, reason }; }

  private handlePlayerMapClick(position: Point): void {
    if (!this.canPlayerInteract()) return this.setFeedback('info', '当前阶段尚未开放战术指令。');
    if (this.state.pendingFortification) { this.placeFortification(this.state.pendingFortification, position); return; }
    if (this.state.pendingSiege) {
      const type = this.state.pendingSiege;
      if (type === 'ladder') {
        const site = CURRENT_MAP.wallAccesses.filter((item) => item.kind === 'ladder-site').sort((a, b) => this.distance(a.groundPosition, position) - this.distance(b.groundPosition, position))[0];
        if (!site || this.distance(site.groundPosition, position) > 90) return this.setFeedback('error', '攻城梯只能部署到西/东公开登墙点。');
        if (this.deploySiege('player', type, site.id)) this.state.pendingSiege = null;
      } else if (this.deploySiege('player', type)) this.state.pendingSiege = null;
      return;
    }
    if (this.state.pendingDeployment) {
      const layer: UnitLayer = this.state.phase === 'defense' && isPointOnWall(CURRENT_MAP, position) ? 'wall' : 'ground';
      const unit = this.deploy('player', this.state.pendingDeployment, position, layer);
      if (unit) { this.state.pendingDeployment = null; this.state.selectedUnitId = unit.id; }
      return;
    }
    if (this.state.status === 'preparation') { const fort = this.findPlayerFortificationAt(position); if (fort) return this.removePlayerFortification(fort.id); }
    const clicked = this.findPlayerUnitAt(position);
    if (clicked) { this.state.selectedUnitId = clicked.id; return this.setFeedback('success', `已选中${UNIT_DEFINITIONS[clicked.type].label}。`); }
    if (this.state.selectedUnitId) {
      const unit = this.state.units.find((item) => item.id === this.state.selectedUnitId);
      const layer: UnitLayer = unit && UNIT_DEFINITIONS[unit.type].canUseWall && isPointOnWall(CURRENT_MAP, position) ? 'wall' : 'ground';
      this.moveUnit('player', this.state.selectedUnitId, position, layer); return;
    }
    this.setFeedback('info', '请先选择部队，或从底部卡牌部署。');
  }

  private spawnInitialUnit(faction: Faction, type: UnitType, position: Point, layer: UnitLayer): UnitState {
    const definition = UNIT_DEFINITIONS[type]; this.unitSequence += 1;
    const unit: UnitState = { id: `${faction}-${type}-${this.unitSequence}`, faction, type, hp: definition.maxHp, maxHp: definition.maxHp,
      members: definition.maxMembers, maxMembers: definition.maxMembers, position: { ...position }, layer, destination: null, destinationLayer: layer,
      navigationPath: [], orderIssuedAt: 0, attackCooldown: 0, holdStrongpointId: null, lastDamagedAt: -99, logisticsProgress: 0 };
    this.state.units.push(unit); if (faction === 'player' && type === 'general') this.state.roster.general = { status: 'deployed', unitId: unit.id }; return unit;
  }

  private deploy(faction: Faction, type: UnitType, position: Point, requestedLayer?: UnitLayer): UnitState | null {
    if (!(faction === 'player' ? this.canPlayerInteract() : this.state.status === 'running')) return null;
    const layer = requestedLayer ?? 'ground'; const definition = UNIT_DEFINITIONS[type];
    const rejection = this.validateDeployment(faction, type, position, layer); if (rejection) { if (faction === 'player') this.setFeedback('error', rejection); return null; }
    this.state.resources[faction].command -= definition.cost; this.state.resources[faction].reserves[type] -= definition.maxMembers;
    const unit = this.spawnInitialUnit(faction, type, position, layer);
    this.events.push({ kind: 'deploy', sessionId: this.state.sessionId, at: this.state.elapsed, position: { ...position }, faction });
    if (faction === 'player') this.setFeedback('success', `${definition.label}进入战场，消耗 ${definition.cost} 军令。`);
    return unit;
  }

  private validateDeployment(faction: Faction, type: UnitType, position: Point, layer: UnitLayer): string | null {
    const definition = UNIT_DEFINITIONS[type]; const scenario = CURRENT_SCENARIOS[this.state.phase];
    if (!isPointInDeploymentZone(scenario, faction, position)) return faction === 'player' ? '部署失败：不在合法部署区，未扣军令。' : '非法部署区域';
    if (layer === 'wall') {
      const defendingFaction = this.state.phase === 'attack' ? 'enemy' : 'player';
      if (faction !== defendingFaction || !definition.canUseWall || !isPointOnWall(CURRENT_MAP, position)) return '部署失败：该单位不能在城墙驻军。';
    } else if (!isPointWalkable(CURRENT_MAP, position, 16, this.navigationObstacles(), this.topology(), 'ground')) return '部署失败：落点不可通行，未扣军令。';
    if (this.state.resources[faction].command + 1e-6 < definition.cost) return '部署失败：军令不足，未扣军令。';
    if (this.state.resources[faction].reserves[type] < definition.maxMembers) return '部署失败：该兵种储备不足。';
    if (type === 'general' && (this.state.units.some((unit) => unit.faction === faction && unit.type === 'general') || (faction === 'player' && this.state.roster.general.status !== 'reserve'))) return '部署失败：将领本半场只能部署一次。';
    if (this.state.units.some((unit) => unit.faction === faction && unit.layer === layer && this.distance(unit.position, position) < 30)) return '部署失败：落点被己方单位占用。';
    return null;
  }

  private deploySiege(faction: Faction, type: SiegeWeaponType, requestedSiteId?: string): SiegeWeaponState | null {
    const attacker: Faction = this.state.phase === 'attack' ? 'player' : 'enemy'; if (faction !== attacker || this.state.status !== 'running') return null;
    const definition = SIEGE_DEFINITIONS[type]; if (this.state.resources[faction].command + 1e-6 < definition.cost) { if (faction === 'player') this.setFeedback('error', '部署失败：军令不足。'); return null; }
    let siteId: string | null = null; let destination = { x: CURRENT_MAP.gate.position.x, y: CURRENT_MAP.gate.position.y + 54 }; let targetId = CURRENT_MAP.gate.id;
    if (type === 'ladder') {
      const sites = CURRENT_MAP.wallAccesses.filter((item) => item.kind === 'ladder-site');
      const site = requestedSiteId ? sites.find((item) => item.id === requestedSiteId) : sites.find((item) => !this.state.siegeWeapons.some((weapon) => weapon.siteId === item.id && weapon.hp > 0));
      if (!site || this.state.siegeWeapons.some((weapon) => weapon.siteId === site.id && weapon.hp > 0)) { if (faction === 'player') this.setFeedback('error', '该登墙点已有攻城梯。'); return null; }
      siteId = site.id; destination = { ...site.groundPosition }; targetId = site.id;
    }
    const spawn = CURRENT_SCENARIOS[this.state.phase].spawnPoints[faction][1] ?? CURRENT_SCENARIOS[this.state.phase].spawnPoints[faction][0];
    const path = findPath(CURRENT_MAP, spawn, destination, definition.radius, this.navigationObstacles(), this.topology(), 'ground');
    if (path.length === 0) return null;
    this.state.resources[faction].command -= definition.cost; this.siegeSequence += 1;
    const weapon: SiegeWeaponState = { id: `${faction}-${type}-${this.siegeSequence}`, faction, type, hp: definition.maxHp, maxHp: definition.maxHp,
      position: { ...spawn }, destination, path, targetId, siteId, status: 'moving', buildProgress: 0, attackCooldown: 0, lastDamagedAt: -99 };
    this.state.siegeWeapons.push(weapon); this.events.push({ kind: 'deploy', sessionId: this.state.sessionId, at: this.state.elapsed, position: { ...spawn }, faction });
    if (faction === 'player') this.setFeedback('success', `${definition.label}从主营地出发，必须护送其抵达目标。`); return weapon;
  }

  private moveUnit(faction: Faction, unitId: string, destination: Point, destinationLayer?: UnitLayer): void {
    if (faction === 'player' && !this.canPlayerInteract()) return;
    const unit = this.state.units.find((item) => item.id === unitId && item.faction === faction); if (!unit) return;
    const target = { x: this.clamp(destination.x, 16, WORLD_WIDTH - 16), y: this.clamp(destination.y, 16, WORLD_HEIGHT - 16) };
    const layer = destinationLayer ?? 'ground'; const path = this.buildLayeredPath(unit, target, layer);
    if (path.length === 0) { if (faction === 'player') this.setFeedback('error', layer === 'wall' && !UNIT_DEFINITIONS[unit.type].canUseWall ? '骑兵不能登墙。' : '移动失败：当前拓扑没有合法路线。'); return; }
    unit.destination = target; unit.destinationLayer = layer; unit.navigationPath = path; unit.orderIssuedAt = this.state.elapsed;
    const point = this.state.strongpoints.find((item) => this.distance(item.position, target) <= item.radius && item.owner === faction);
    unit.holdStrongpointId = point?.id ?? null;
    if (faction === 'player') this.setFeedback('success', point ? `${UNIT_DEFINITIONS[unit.type].label}将驻守 ${point.id} 据点。` : `${UNIT_DEFINITIONS[unit.type].label}已收到路线命令。`);
  }

  private buildLayeredPath(unit: UnitState, destination: Point, layer: UnitLayer): NavigationWaypoint[] {
    const definition = UNIT_DEFINITIONS[unit.type]; if (layer === 'wall' && !definition.canUseWall) return [];
    if (unit.layer === layer) return findPath(CURRENT_MAP, unit.position, destination, definition.radius + 1, this.navigationObstacles(), this.topology(), layer).map((point) => ({ ...point, layer }));
    const activeLadders = new Set(this.state.siegeWeapons.filter((weapon) => weapon.type === 'ladder' && weapon.status === 'active' && weapon.hp > 0).map((weapon) => weapon.siteId));
    const activeBreaches = new Set(this.state.wallSegments.filter((segment) => segment.destroyed).map((segment) => segment.id));
    const accesses = CURRENT_MAP.wallAccesses.filter((access) => access.kind === 'stairs' || (access.kind === 'ladder-site' && activeLadders.has(access.id)) || (access.kind === 'breach' && access.linkedSegmentId && activeBreaches.has(access.linkedSegmentId)));
    let best: NavigationWaypoint[] = []; let bestLength = Infinity;
    for (const access of accesses) {
      const groundStart = unit.layer === 'ground' ? unit.position : access.groundPosition;
      const groundGoal = unit.layer === 'ground' ? access.groundPosition : destination;
      const wallStart = unit.layer === 'wall' ? unit.position : access.wallPosition;
      const wallGoal = unit.layer === 'wall' ? access.wallPosition : destination;
      const groundPath = findPath(CURRENT_MAP, groundStart, groundGoal, definition.radius + 1, this.navigationObstacles(), this.topology(), 'ground');
      const wallPath = findPath(CURRENT_MAP, wallStart, wallGoal, 1, [], this.topology(), 'wall');
      if (groundPath.length === 0 || wallPath.length === 0) continue;
      const path: NavigationWaypoint[] = unit.layer === 'ground'
        ? [...groundPath.map((point) => ({ ...point, layer: 'ground' as const })), { ...access.wallPosition, layer: 'wall', transition: true }, ...wallPath.map((point) => ({ ...point, layer: 'wall' as const }))]
        : [...wallPath.map((point) => ({ ...point, layer: 'wall' as const })), { ...access.groundPosition, layer: 'ground', transition: true }, ...groundPath.map((point) => ({ ...point, layer: 'ground' as const }))];
      const length = path.reduce((sum, point, index) => sum + this.distance(index === 0 ? unit.position : path[index - 1], point), 0);
      if (length < bestLength) { best = path; bestLength = length; }
    }
    return best;
  }

  private updateStrongpoints(dt: number): void {
    for (const point of this.state.strongpoints) {
      const player = this.state.units.filter((unit) => unit.faction === 'player' && unit.layer === 'ground' && unit.hp > 0 && this.distance(unit.position, point.position) <= point.radius).length;
      const enemy = this.state.units.filter((unit) => unit.faction === 'enemy' && unit.layer === 'ground' && unit.hp > 0 && this.distance(unit.position, point.position) <= point.radius).length;
      if (player > 0 && enemy > 0) { point.status = 'contested'; continue; }
      const capturing: Faction | null = player > 0 ? 'player' : enemy > 0 ? 'enemy' : null;
      if (!capturing) { point.status = point.owner ? `${point.owner}-controlled` : 'neutral'; point.captureProgress = Math.max(0, point.captureProgress - dt * 0.5); continue; }
      if (point.owner === capturing) { point.status = `${capturing}-controlled`; point.captureProgress = 0; continue; }
      point.status = 'contested'; point.captureProgress += dt;
      if (point.captureProgress >= point.captureSeconds) {
        point.owner = capturing; point.status = `${capturing}-controlled`; point.captureProgress = 0;
        this.events.push({ kind: 'capture', sessionId: this.state.sessionId, at: this.state.elapsed, position: { ...point.position }, faction: capturing, strongpointId: point.id });
        if (capturing === 'player') this.setFeedback('success', `${point.id} ${point.label}已由我方控制，视野与前沿后勤生效。`);
      }
    }
  }

  private updateLogistics(dt: number): void {
    for (const unit of this.state.units) {
      if (unit.layer !== 'ground' || unit.hp <= 0 || this.state.elapsed - unit.lastDamagedAt < 2.5) { unit.logisticsProgress = 0; continue; }
      const point = this.state.strongpoints.find((item) => item.owner === unit.faction && item.status === `${unit.faction}-controlled` && this.distance(unit.position, item.position) <= item.radius);
      if (!point) { unit.logisticsProgress = 0; continue; }
      const aliveCap = unit.maxHp * (unit.members / unit.maxMembers); unit.hp = Math.min(aliveCap, unit.hp + point.healingRate * dt);
      if (unit.members >= unit.maxMembers) continue;
      unit.logisticsProgress += dt;
      if (unit.logisticsProgress < point.reinforcementInterval) continue;
      const resource = this.state.resources[unit.faction];
      if (resource.reserves[unit.type] > 0 && resource.command >= TUNING_BASELINE.reinforcementCommandCost) {
        resource.reserves[unit.type] -= 1; resource.command -= TUNING_BASELINE.reinforcementCommandCost; unit.members += 1;
        unit.hp = Math.min(unit.maxHp * (unit.members / unit.maxMembers), unit.hp + unit.maxHp / unit.maxMembers); unit.logisticsProgress = 0;
      }
    }
  }

  private updateGate(dt: number): void {
    const gate = this.state.gate; gate.emergencyLockRemaining = Math.max(0, gate.emergencyLockRemaining - dt);
    if (gate.status === 'opening') { gate.transitionProgress += dt / CURRENT_MAP.gate.openSeconds; if (gate.transitionProgress >= 1) this.setGateStatus('open'); }
    else if (gate.status === 'closing') {
      if (!this.isGateContested()) { gate.transitionProgress += dt / CURRENT_MAP.gate.closeSeconds; if (gate.transitionProgress >= 1) this.setGateStatus(gate.hp < gate.maxHp ? 'damaged' : 'closed'); }
    } else if (gate.status === 'repairing') {
      if (this.isGateSafeForRepair()) { gate.hp = Math.min(gate.repairCap, gate.hp + CURRENT_MAP.gate.repairPerSecond * dt); if (gate.hp >= gate.repairCap) this.setGateStatus(gate.hp < gate.maxHp ? 'damaged' : 'closed'); }
      else this.setGateStatus(gate.hp < gate.maxHp ? 'damaged' : 'closed');
    }
  }
  private controlGate(action: 'open' | 'close' | 'emergency-close' | 'repair'): void {
    if (this.state.phase !== 'defense' || this.state.gate.owner !== 'player') return this.setFeedback('error', '仅防守方可以控制主城门。');
    const gate = this.state.gate; if (gate.status === 'destroyed') return this.setFeedback('error', '城门已彻底摧毁，本半场形成永久缺口。');
    if (action === 'open') {
      if (gate.emergencyLockRemaining > 0) return this.setFeedback('error', '紧急封门锁定尚未解除。');
      if (['closed', 'damaged'].includes(gate.status)) { gate.transitionProgress = 0; this.setGateStatus('opening'); this.setFeedback('info', '城门正在开启：通路即将对双方开放。'); }
    } else if (action === 'close') {
      if (this.isGateContested()) return this.setFeedback('error', '门洞存在敌军，无法安全关门。');
      if (gate.status === 'open') { gate.transitionProgress = 0; this.setGateStatus('closing'); this.setFeedback('info', '城门正在关闭。'); }
    } else if (action === 'emergency-close') {
      if (!['open', 'opening'].includes(gate.status)) return;
      gate.hp = Math.max(1, gate.hp - TUNING_BASELINE.emergencyGateDamage); gate.repairCap = Math.min(gate.repairCap, gate.hp);
      gate.emergencyLockRemaining = TUNING_BASELINE.emergencyGateLockSeconds; gate.transitionProgress = 0; this.setGateStatus('closing');
      this.setFeedback('error', '已执行紧急封门：城外友军继续存在，城门承受额外损伤。');
    } else if (action === 'repair') {
      if (!this.isGateSafeForRepair()) return this.setFeedback('error', '修复失败：城门必须关闭、门口无敌军且脱离攻击。');
      gate.repairCount += 1; gate.repairCap = Math.max(gate.maxHp * 0.45, gate.maxHp * (1 - gate.repairCount * TUNING_BASELINE.repairCapLossPerCycle));
      gate.transitionProgress = 0; this.setGateStatus('repairing'); this.setFeedback('success', '工程队开始逐步修复城门。');
    }
  }
  private setGateStatus(status: GateStatus): void { this.state.gate.status = status; this.state.gate.transitionProgress = 0; this.events.push({ kind: 'gate', sessionId: this.state.sessionId, at: this.state.elapsed, position: { ...this.state.gate.position }, faction: this.state.gate.owner, status }); this.repathAllUnits(); }
  private isGateContested(): boolean { const enemy: Faction = this.state.gate.owner === 'player' ? 'enemy' : 'player'; return this.state.units.some((unit) => unit.faction === enemy && unit.layer === 'ground' && this.distance(unit.position, this.state.gate.position) <= CURRENT_MAP.gate.contestRadius); }
  private isGateSafeForRepair(): boolean { return ['closed', 'damaged', 'repairing'].includes(this.state.gate.status) && !this.isGateContested() && this.state.elapsed - this.state.gate.lastDamagedAt >= TUNING_BASELINE.gateRepairSafetySeconds; }

  private updateSiegeWeapons(dt: number): void {
    for (const weapon of this.state.siegeWeapons) {
      if (weapon.hp <= 0 || weapon.status === 'destroyed' || weapon.status === 'active') continue;
      const definition = SIEGE_DEFINITIONS[weapon.type]; weapon.attackCooldown = Math.max(0, weapon.attackCooldown - dt);
      if (weapon.status === 'moving') {
        if (weapon.path.length === 0 || this.distance(weapon.position, weapon.destination) < 2) { weapon.position = { ...weapon.destination }; weapon.status = weapon.type === 'ladder' ? 'building' : 'attacking'; continue; }
        this.advanceAlongPath(weapon, definition.speed, dt);
      } else if (weapon.status === 'building') {
        weapon.buildProgress += dt; if (weapon.buildProgress >= definition.buildSeconds) { weapon.status = 'active'; if (weapon.faction === 'player') this.setFeedback('success', '攻城梯架设完成，合法登墙节点已加入寻路。'); this.repathAllUnits(); }
      } else if (weapon.status === 'attacking' && weapon.type === 'ram' && weapon.attackCooldown <= 0) {
        if (this.state.gate.status !== 'destroyed') this.damageGate(definition.damage, weapon.faction, weapon.position);
        weapon.attackCooldown = definition.attackInterval;
      }
    }
  }
  private advanceAlongPath(weapon: SiegeWeaponState, speed: number, dt: number): void {
    const next = weapon.path[0]; if (!next) return; const distance = this.distance(weapon.position, next);
    if (distance < 1) { weapon.position = { ...next }; weapon.path.shift(); return; }
    const travel = Math.min(distance, speed * dt); weapon.position.x += ((next.x - weapon.position.x) / distance) * travel; weapon.position.y += ((next.y - weapon.position.y) / distance) * travel;
  }

  private updateDefenseWeapons(dt: number): void {
    for (const weapon of this.state.defenseWeapons) {
      if (weapon.hp <= 0) continue; weapon.attackCooldown = Math.max(0, weapon.attackCooldown - dt); if (weapon.attackCooldown > 0 || weapon.charges <= 0) continue;
      const definition = DEFENSE_WEAPON_DEFINITIONS[weapon.type]; const enemy: Faction = weapon.faction === 'player' ? 'enemy' : 'player';
      const siege = this.state.siegeWeapons.filter((item) => item.faction === enemy && item.hp > 0 && this.distance(item.position, weapon.position) <= definition.range).sort((a, b) => this.distance(a.position, weapon.position) - this.distance(b.position, weapon.position))[0];
      const unit = this.state.units.filter((item) => item.faction === enemy && item.hp > 0 && this.distance(item.position, weapon.position) <= definition.range && (weapon.type !== 'rockfall' || item.layer === 'ground')).sort((a, b) => this.distance(a.position, weapon.position) - this.distance(b.position, weapon.position))[0];
      const target = weapon.priority === 'siege' ? siege ?? unit : unit ?? siege; if (!target) continue;
      target.hp = Math.max(0, target.hp - definition.damage); if ('members' in target) { target.lastDamagedAt = this.state.elapsed; this.syncMembers(target); } else target.lastDamagedAt = this.state.elapsed;
      weapon.attackCooldown = definition.attackInterval; if (weapon.type === 'rockfall') weapon.charges -= 1;
      this.events.push({ kind: 'structure-hit', sessionId: this.state.sessionId, at: this.state.elapsed, source: { ...weapon.position }, target: { ...target.position }, damage: definition.damage, faction: weapon.faction });
    }
  }

  private updateUnits(dt: number): void {
    for (const unit of [...this.state.units].sort((a, b) => a.id.localeCompare(b.id))) {
      if (unit.hp <= 0 || ['ended', 'phase-ended'].includes(this.state.status)) continue;
      unit.attackCooldown = Math.max(0, unit.attackCooldown - dt); const definition = UNIT_DEFINITIONS[unit.type]; const target = this.findAttackTarget(unit);
      if (target) { if (unit.attackCooldown <= 0) { this.applyAttack(unit, target, definition.damage); unit.attackCooldown = definition.attackInterval; } continue; }
      if (unit.destination) this.advanceUnit(unit, definition.speed, dt);
    }
  }

  private findAttackTarget(unit: UnitState): DamageTarget | null {
    const definition = UNIT_DEFINITIONS[unit.type]; const enemy: Faction = unit.faction === 'player' ? 'enemy' : 'player'; const candidates: DamageTarget[] = [];
    candidates.push(...this.state.units.filter((item) => item.faction === enemy && item.hp > 0 && (item.layer === unit.layer || unit.type === 'archer')).map((entity) => ({ kind: 'unit' as const, entity })));
    if (unit.layer === 'ground') {
      candidates.push(...this.state.fortifications.filter((item) => item.faction === enemy && item.hp > 0).map((entity) => ({ kind: 'fortification' as const, entity })));
      candidates.push(...this.state.siegeWeapons.filter((item) => item.faction === enemy && item.hp > 0).map((entity) => ({ kind: 'siege' as const, entity })));
    }
    candidates.push(...this.state.defenseWeapons.filter((item) => item.faction === enemy && item.hp > 0 && (item.layer === unit.layer || unit.type === 'archer')).map((entity) => ({ kind: 'defense-weapon' as const, entity })));
    if (unit.faction !== this.state.gate.owner && this.state.gate.status !== 'destroyed' && unit.layer === 'ground') candidates.push({ kind: 'gate', entity: this.state.gate });
    if (unit.faction !== this.state.gate.owner && unit.layer === 'ground') for (const segment of this.state.wallSegments.filter((item) => item.breachable && !item.destroyed)) candidates.push({ kind: 'wall', entity: segment, position: this.wallSegmentCenter(segment.id) });
    if (unit.faction !== this.state.objective.owner && unit.layer === 'ground') candidates.push({ kind: 'objective', entity: this.state.objective });
    const priority: Record<DamageTarget['kind'], number> = { unit: 0, siege: 1, 'defense-weapon': 1, fortification: 2, gate: 3, wall: 3, objective: 4 };
    return candidates.map((target) => { const position = target.kind === 'wall' ? target.position : target.entity.position; return { target, position, distance: this.distance(unit.position, position), radius: this.targetRadius(target) }; })
      .filter(({ distance, radius, position }) => distance <= definition.attackRange + radius && (unit.layer === 'wall' || hasLineOfSight(CURRENT_MAP, unit.position, position, 1, [], this.topology(), 'ground')))
      .sort((a, b) => priority[a.target.kind] - priority[b.target.kind] || a.distance - b.distance)[0]?.target ?? null;
  }

  private applyAttack(source: UnitState, target: DamageTarget, rawDamage: number): void {
    const position = target.kind === 'wall' ? target.position : target.entity.position; let damage = rawDamage;
    if (target.kind === 'unit') damage = this.damageAgainstUnit(target.entity, rawDamage);
    if (target.kind === 'gate') { this.damageGate(damage, source.faction, source.position); return; }
    if (target.kind === 'wall') {
      target.entity.hp = Math.max(0, target.entity.hp - damage); if (target.entity.hp === 0 && !target.entity.destroyed) { target.entity.destroyed = true; this.setFeedback('success', `${target.entity.label}被摧毁，真实破口已加入寻路。`); this.repathAllUnits(); }
    } else {
      target.entity.hp = Math.max(0, target.entity.hp - damage);
      if (target.kind === 'unit') { target.entity.lastDamagedAt = this.state.elapsed; this.syncMembers(target.entity); }
      if (target.kind === 'siege') target.entity.lastDamagedAt = this.state.elapsed;
    }
    this.events.push({ kind: target.kind === 'fortification' ? 'fortification-hit' : target.kind === 'unit' || target.kind === 'objective' ? 'attack' : 'structure-hit', sessionId: this.state.sessionId, at: this.state.elapsed, source: { ...source.position }, target: { ...position }, damage, faction: source.faction });
  }
  private damageGate(damage: number, faction: Faction, source: Point): void {
    const gate = this.state.gate; gate.hp = Math.max(0, gate.hp - damage); gate.lastDamagedAt = this.state.elapsed;
    if (gate.hp === 0 && gate.status !== 'destroyed') { gate.status = 'destroyed'; gate.transitionProgress = 0; this.setFeedback(faction === 'player' ? 'success' : 'error', '主城门已摧毁，永久缺口改变了地面寻路。'); this.repathAllUnits(); }
    else if (['closed', 'damaged', 'repairing'].includes(gate.status)) gate.status = 'damaged';
    this.events.push({ kind: 'structure-hit', sessionId: this.state.sessionId, at: this.state.elapsed, source: { ...source }, target: { ...gate.position }, damage, faction });
  }
  private targetRadius(target: DamageTarget): number { if (target.kind === 'unit') return UNIT_DEFINITIONS[target.entity.type].radius; if (target.kind === 'fortification') return FORTIFICATION_DEFINITIONS[target.entity.type].radius; if (target.kind === 'siege') return SIEGE_DEFINITIONS[target.entity.type].radius; if (target.kind === 'objective') return target.entity.radius; if (target.kind === 'gate') return CURRENT_MAP.gate.width / 2; return 20; }
  private damageAgainstUnit(target: UnitState, rawDamage: number): number { const protectedByCover = this.state.fortifications.some((fort) => fort.faction === target.faction && fort.type === 'cover' && fort.hp > 0 && this.distance(fort.position, target.position) <= FORTIFICATION_DEFINITIONS.cover.radius + 54); return protectedByCover ? rawDamage * (1 - (FORTIFICATION_DEFINITIONS.cover.protection ?? 0)) : rawDamage; }
  private syncMembers(unit: UnitState): void { const perMember = unit.maxHp / unit.maxMembers; unit.members = Math.max(unit.hp > 0 ? 1 : 0, Math.ceil(unit.hp / perMember)); }

  private advanceUnit(unit: UnitState, baseSpeed: number, dt: number): void {
    const next = unit.navigationPath[0]; if (!unit.destination || !next) { unit.destination = null; return; }
    const distance = this.distance(unit.position, next);
    if (distance < 0.7) { unit.position = { x: next.x, y: next.y }; unit.layer = next.layer; unit.navigationPath.shift(); if (unit.navigationPath.length === 0) unit.destination = null; return; }
    const travel = Math.min(distance, baseSpeed * this.movementMultiplier(unit) * dt); unit.position.x += ((next.x - unit.position.x) / distance) * travel; unit.position.y += ((next.y - unit.position.y) / distance) * travel;
  }
  private movementMultiplier(unit: UnitState): number { let multiplier = 1; if (unit.layer === 'wall') return 0.86; for (const fort of this.state.fortifications) if (fort.faction !== unit.faction && fort.type === 'stakes' && fort.hp > 0 && this.distance(unit.position, fort.position) <= FORTIFICATION_DEFINITIONS.stakes.radius + UNIT_DEFINITIONS[unit.type].radius + 14) multiplier = Math.min(multiplier, unit.type === 'cavalry' ? FORTIFICATION_DEFINITIONS.stakes.cavalrySlowMultiplier ?? 1 : FORTIFICATION_DEFINITIONS.stakes.slowMultiplier ?? 1); return multiplier; }

  private removeDestroyedEntities(): void {
    const dead = this.state.units.filter((unit) => unit.hp <= 0); for (const unit of dead) { this.events.push({ kind: 'death', sessionId: this.state.sessionId, at: this.state.elapsed, position: { ...unit.position }, faction: unit.faction }); if (this.state.selectedUnitId === unit.id) this.state.selectedUnitId = null; if (unit.faction === 'player' && unit.type === 'general') this.state.roster.general = { status: 'fallen', unitId: null }; }
    if (dead.length) this.state.units = this.state.units.filter((unit) => unit.hp > 0);
    const destroyedForts = this.state.fortifications.filter((item) => item.hp <= 0); if (destroyedForts.length) { for (const item of destroyedForts) this.events.push({ kind: 'fortification-destroyed', sessionId: this.state.sessionId, at: this.state.elapsed, position: { ...item.position }, faction: item.faction }); this.state.fortifications = this.state.fortifications.filter((item) => item.hp > 0); this.repathAllUnits(); }
    for (const weapon of this.state.siegeWeapons) if (weapon.hp <= 0 && weapon.status !== 'destroyed') { weapon.status = 'destroyed'; this.events.push({ kind: 'structure-destroyed', sessionId: this.state.sessionId, at: this.state.elapsed, position: { ...weapon.position }, faction: weapon.faction }); this.repathAllUnits(); }
    const destroyedWeapons = this.state.defenseWeapons.filter((item) => item.hp <= 0); if (destroyedWeapons.length) { for (const item of destroyedWeapons) this.events.push({ kind: 'structure-destroyed', sessionId: this.state.sessionId, at: this.state.elapsed, position: { ...item.position }, faction: item.faction }); this.state.defenseWeapons = this.state.defenseWeapons.filter((item) => item.hp > 0); }
  }

  private canBuildFortifications(): boolean { if (this.state.phase !== 'defense' || !this.canPlayerInteract()) return false; if (this.state.status === 'preparation') return true; return this.state.strongpoints.some((point) => point.owner === 'player' && point.status === 'player-controlled'); }
  private placeFortification(type: FortificationType, position: Point): FortificationState | null { const rejection = this.validateFortificationPlacement(type, position); this.state.fortificationPreview = { position: { ...position }, legal: rejection === null, reason: rejection }; if (rejection) { this.setFeedback('error', rejection); return null; } const definition = FORTIFICATION_DEFINITIONS[type]; this.fortificationSequence += 1; const fort: FortificationState = { id: `player-${type}-${this.fortificationSequence}`, faction: 'player', type, hp: definition.maxHp, maxHp: definition.maxHp, position: { ...position }, rotation: 0, locked: this.state.status !== 'preparation', preset: false, discoveredBy: { player: true, enemy: false } }; this.state.fortifications.push(fort); this.state.pendingFortification = null; this.state.fortificationPreview = null; this.repathAllUnits(); this.setFeedback('success', `${definition.label}构筑完成。`); return fort; }
  private validateFortificationPlacement(type: FortificationType, position: Point): string | null { if (!this.canBuildFortifications()) return '当前不能构筑工事。'; if (this.playerFortificationCount() >= this.state.fortificationLimit) return '工事额度已用尽。'; const legalZone = this.state.status === 'preparation' ? isPointInDeploymentZone(CURRENT_SCENARIOS.defense, 'player', position) : this.state.strongpoints.some((point) => point.owner === 'player' && point.status === 'player-controlled' && this.distance(point.position, position) <= point.radius); if (!legalZone) return '只能在守备区或已重新控制的前沿据点构筑。'; const definition = FORTIFICATION_DEFINITIONS[type]; if (!isPointWalkable(CURRENT_MAP, position, definition.radius + 3, [], this.topology(), 'ground')) return '位置不可通行。'; if (this.state.fortifications.some((item) => this.distance(item.position, position) < definition.radius + FORTIFICATION_DEFINITIONS[item.type].radius + 10)) return '与现有工事重叠。'; return null; }
  private removePlayerFortification(id: string): void { if (this.state.status !== 'preparation') return; const target = this.state.fortifications.find((item) => item.id === id && item.faction === 'player' && !item.locked); if (!target) return; this.state.fortifications = this.state.fortifications.filter((item) => item.id !== id); this.repathAllUnits(); }
  private findPlayerFortificationAt(position: Point): FortificationState | undefined { return this.state.fortifications.find((item) => item.faction === 'player' && !item.locked && this.distance(item.position, position) <= FORTIFICATION_DEFINITIONS[item.type].radius + 8); }
  private findPlayerUnitAt(position: Point): UnitState | undefined { return [...this.state.units].filter((unit) => unit.faction === 'player').sort((a, b) => this.distance(a.position, position) - this.distance(b.position, position)).find((unit) => this.distance(unit.position, position) <= UNIT_DEFINITIONS[unit.type].radius + 12); }
  private playerFortificationCount(): number { return this.state.fortifications.filter((item) => item.faction === 'player' && !item.preset).length; }
  private lockPlayerFortifications(): void { for (const item of this.state.fortifications) if (item.faction === 'player') item.locked = true; }

  private navigationObstacles(): Array<{ position: Point; radius: number }> { return this.state.fortifications.filter((item) => item.hp > 0 && FORTIFICATION_DEFINITIONS[item.type].blocksPath).map((item) => ({ position: item.position, radius: FORTIFICATION_DEFINITIONS[item.type].radius })); }
  private topology(): NavigationTopology { return { gatePassable: ['open', 'destroyed'].includes(this.state.gate.status), breachedSegmentIds: this.state.wallSegments.filter((segment) => segment.destroyed).map((segment) => segment.id) }; }
  private repathAllUnits(): void { for (const unit of this.state.units) if (unit.destination) { const path = this.buildLayeredPath(unit, unit.destination, unit.destinationLayer); unit.navigationPath = path; if (!path.length) unit.destination = null; } }
  private wallSegmentCenter(id: string): Point { const definition = CURRENT_MAP.wallSegments.find((segment) => segment.id === id)!; return { x: (definition.from.x + definition.to.x) / 2, y: (definition.from.y + definition.to.y) / 2 }; }
  private regenerateCommand(dt: number): void { for (const faction of ['player', 'enemy'] as const) { const resource = this.state.resources[faction]; resource.command = Math.min(resource.maxCommand, resource.command + COMMAND_REGEN_PER_SECOND * dt); } }

  private resolvePhaseEnd(): void { const expired = this.state.elapsed >= PHASE_DURATION_SECONDS[this.state.phase]; if (this.state.phase === 'attack') { if (this.state.objective.hp <= 0) this.finishAttack(true, 'flag-destroyed'); else if (expired) this.finishAttack(false, 'time-expired'); } else { if (this.state.objective.hp <= 0) this.finishDefense(false, 'flag-destroyed'); else if (expired) this.finishDefense(true, 'time-expired'); } }
  private createResult(phase: BattlePhase, success: boolean, reason: HalfResult['reason']): HalfResult { return { phase, success, reason, elapsed: this.state.elapsed, objectiveHp: this.state.objective.hp }; }
  private finishAttack(success: boolean, reason: HalfResult['reason']): void { this.state.halfResults = [...this.state.halfResults, this.createResult('attack', success, reason)]; this.state.status = 'phase-ended'; this.state.transitionRemaining = PHASE_RESULT_SECONDS; this.clearSelections(); this.setFeedback(success ? 'success' : 'error', success ? '要塞核心已摧毁，正在创建全新防守半场。' : '进攻时间结束，正在创建全新防守半场。'); this.events.push({ kind: 'phase-ended', sessionId: this.state.sessionId, at: this.state.elapsed, phase: 'attack', success }); }
  private finishDefense(success: boolean, reason: HalfResult['reason']): void { this.state.halfResults = [...this.state.halfResults, this.createResult('defense', success, reason)]; this.state.status = 'ended'; this.state.winner = success ? 'player' : 'enemy'; this.clearSelections(); this.setFeedback(success ? 'success' : 'error', success ? '守城时间结束，要塞核心仍然屹立。' : '要塞核心被摧毁，本次测试结束。'); this.events.push({ kind: 'phase-ended', sessionId: this.state.sessionId, at: this.state.elapsed, phase: 'defense', success }); this.events.push({ kind: 'battle-ended', sessionId: this.state.sessionId, at: this.state.elapsed, winner: this.state.winner }); }
  private clearPending(): void { this.state.pendingDeployment = null; this.state.pendingSiege = null; this.state.pendingFortification = null; this.state.fortificationPreview = null; }
  private clearSelections(): void { this.clearPending(); this.state.selectedUnitId = null; }
  private refreshVisibility(): void { updateVisibility(this.state, 'player'); updateVisibility(this.state, 'enemy'); }
  private sanitizeObservedUnit(unit: UnitState): UnitState { return { ...unit, position: { ...unit.position }, destination: null, navigationPath: [], orderIssuedAt: 0 }; }
  private distance(a: Point, b: Point): number { return Math.hypot(a.x - b.x, a.y - b.y); }
  private clamp(value: number, min: number, max: number): number { return Math.max(min, Math.min(max, value)); }
}
