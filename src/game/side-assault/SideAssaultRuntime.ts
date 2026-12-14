import { ControlSimulation, type ActorBoundCommandPort } from '../g1/ControlSimulation';
import {
  findGroundPath,
  hasGroundLineOfSight,
  isGroundPointWalkable,
  type GroundNavigationMap,
} from '../g1/groundNavigation';
import { resolveOrdinaryDamage } from '../g1/OrdinaryDamage';
import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import { visibleEnemySquads } from '../g1/SquadVisibility';
import type { ControlSimulationFixture } from '../g1/VillageControlFixture';
import type { GameplayRole, Point, SquadState, VillageControlState } from '../g1/types';
import { NO328_SIDE_ASSAULT_S0 } from './SideAssaultConfig';
import {
  SIDE_ASSAULT_RULES_BUILD_HASH,
  SIDE_ASSAULT_RULES_BUILD_ID,
} from './SideAssaultBuildIdentity';
import { NO328_SIDE_ASSAULT_MAP } from './SideAssaultMap';
import {
  SIDE_ASSAULT_FIXED_STEP_SECONDS,
  SIDE_ASSAULT_MODE_ID,
  type SideAssaultActionResult,
  type SideAssaultAnimationIntent,
  type SideAssaultCommandKind,
  type SideAssaultCommandRequest,
  type SideAssaultConfig,
  type SideAssaultEvent,
  type SideAssaultMapBindingDefinition,
  type SideAssaultPhase,
  type SideAssaultPresentationEntity,
  type SideAssaultPresentationSnapshot,
  type SideAssaultPresentationUnit,
  type SideAssaultProjectileState,
  type SideAssaultResult,
  type SideAssaultResultReason,
  type SideAssaultRouteConnectorDefinition,
  type SideAssaultRouteDefinition,
  type SideAssaultRouteId,
  type SideAssaultRosterEntry,
  type SideAssaultRuntimeMap,
  type SideAssaultSnapshot,
  type SideAssaultStationFormationLayer,
  type SideAssaultStructureId,
  type SideAssaultStructureState,
  type SideAssaultTaskKind,
  type SideAssaultTaskState,
} from './types';

const PLAYER_ACTOR_ID = 'side-assault-local-player';
const DEFENDER_ACTOR_ID = 'side-assault-defense-ai';
const EVENT_LIMIT = 16_384;
const ARRIVAL_EPSILON = 2;
const OCCUPANCY_PADDING = 4;
const LOCAL_RESPONSE_RADIUS = 230;
const STATION_LATERAL_SPACING = 30;
const STATION_LATERAL_STEPS = Object.freeze([0, 1, -1]);
const ROUTE_IDS: readonly SideAssaultRouteId[] = ['MAIN', 'FLANK'];

interface MutableStructureState {
  structureId: SideAssaultStructureId;
  hp: number;
  maxHp: number;
  status: 'ACTIVE' | 'DESTROYED';
  position: Point;
}

interface MovementStep {
  readonly point: Point;
  readonly connectorId: string;
  readonly arrivalStageIndex: number | null;
  readonly switchRouteId: SideAssaultRouteId | null;
}

interface MutableTaskState {
  squadId: string;
  command: SideAssaultTaskKind;
  routeId: SideAssaultRouteId;
  targetRouteId: SideAssaultRouteId | null;
  stageIndex: number;
  movementPlan: MovementStep[];
  movementIndex: number;
  currentConnectorId: string | null;
  targetStructureId: SideAssaultStructureId | null;
  rallyPoint: Point | null;
  stationId: string | null;
  station: Point | null;
  stationFormationLayer: SideAssaultStationFormationLayer | null;
  status: SideAssaultTaskState['status'];
  structureHitCount: number;
  temporaryTargetSquadId: string | null;
  pursuitOrigin: Point | null;
  pursuitTicks: number;
  returnAnchor: Point | null;
  reacquireBlockedTargetSquadId: string | null;
  readonly laneOffset: number;
}

interface DefenderPlan {
  readonly squadId: string;
  readonly home: Point;
  temporaryTargetSquadId: string | null;
  pursuitOrigin: Point | null;
  pursuitTicks: number;
  returning: boolean;
}

interface StationGeometry {
  readonly candidateId: string;
  readonly structureId: SideAssaultStructureId;
  readonly position: Point;
  readonly band: 'MELEE' | 'RANGED';
  readonly formationLayer: SideAssaultStationFormationLayer;
  readonly preference: number;
}

interface StationReservation extends StationGeometry {
  readonly squadId: string;
  readonly role: GameplayRole;
}

interface MutableProjectileState {
  attackId: string;
  sourceStructureId: 'TOWER_01';
  targetSquadId: string;
  launchTick: number;
  hitTick: number;
  baseDamage: number;
  resolvedDamage: number;
}

interface StructureStrikeIntent {
  readonly squadId: string;
  readonly structureId: SideAssaultStructureId;
  readonly baseDamage: number;
}

export interface SideAssaultRuntimeOptions {
  readonly map?: Readonly<SideAssaultRuntimeMap>;
  readonly config?: Readonly<SideAssaultConfig>;
}

/**
 * Independent SIDE_ASSAULT_MODE_V1 rules composition. Movement and ordinary
 * squad combat are changed only through the fixed-step G1 ControlSimulation;
 * this sibling layer owns camp sorties, route graphs, structures and commands.
 */
export class SideAssaultRuntime {
  private readonly map: Readonly<SideAssaultRuntimeMap>;
  private readonly config: Readonly<SideAssaultConfig>;
  private readonly lineOfSightMap: Readonly<GroundNavigationMap>;
  private control!: ControlSimulation;
  private playerPort!: ActorBoundCommandPort;
  private defenderPort!: ActorBoundCommandPort;
  private readonly structures = new Map<SideAssaultStructureId, MutableStructureState>();
  private readonly tasks = new Map<string, MutableTaskState>();
  private readonly defenderPlans = new Map<string, DefenderPlan>();
  private readonly deployedPlayerSquadIds = new Set<string>();
  private readonly structureCooldownTicks = new Map<string, number>();
  private readonly stationReservations = new Map<string, StationReservation>();
  private readonly squadStationReservations = new Map<string, StationReservation>();
  private readonly stationGeometryCache = new Map<string, readonly StationGeometry[]>();
  private readonly pendingProjectiles = new Map<string, MutableProjectileState>();
  private readonly events: SideAssaultEvent[] = [];
  private phase: SideAssaultPhase = 'PREPARATION';
  private tick = 0;
  private preparationTicks = 0;
  private combatTicks = 0;
  private matchSequence = 0;
  private snapshotSequence = 0;
  private eventSequence = 0;
  private commandSequence = 0;
  private projectileSequence = 0;
  private matchId = '';
  private selectedRole: GameplayRole | null = null;
  private selectedRoute: SideAssaultRouteId | null = null;
  private rallyRemaining: 0 | 1 = 1;
  private towerCooldownTicks = 0;
  private towerTargetSquadId: string | null = null;
  private result: SideAssaultResult | null = null;
  private lastCommand: SideAssaultCommandKind | null = null;
  private lastCommandAccepted: boolean | null = null;
  private lastCommandReason: string | null = null;

  public constructor(options: Readonly<SideAssaultRuntimeOptions> = {}) {
    this.map = options.map ?? NO328_SIDE_ASSAULT_MAP;
    this.config = options.config ?? NO328_SIDE_ASSAULT_S0;
    if (this.config.fixedStepSeconds !== SIDE_ASSAULT_FIXED_STEP_SECONDS) {
      throw new RangeError('SideAssaultRuntime requires a fixed 50ms S0 config.');
    }
    const excludedSelfObstacleIds = new Set([
      'side-assault-tower-footprint',
      'side-assault-core-01-footprint',
    ]);
    this.lineOfSightMap = deepFreeze({
      ...this.map.navigation,
      bounds: { ...this.map.navigation.bounds },
      playableArea: this.map.navigation.playableArea.map(clonePoint),
      obstacles: this.map.navigation.obstacles
        .filter((obstacle) => !excludedSelfObstacleIds.has(obstacle.id))
        .map((obstacle) => ({ id: obstacle.id, points: obstacle.points.map(clonePoint) })),
    });
    this.createMatch();
  }

  public restart(): Readonly<SideAssaultPresentationSnapshot> {
    this.createMatch();
    return this.getPresentationSnapshot();
  }

  public startEarly(): boolean {
    if (this.phase !== 'PREPARATION') return false;
    this.startCombat();
    return true;
  }

  public selectRole(role: GameplayRole): Readonly<SideAssaultActionResult> {
    if (this.phase === 'RESULT') return action(false, 'NOT_ACTIVE');
    if (!this.remainingRoster().some((entry) => entry.role === role)) {
      this.selectedRole = null;
      return action(false, 'ROLE_EXHAUSTED');
    }
    this.selectedRole = this.selectedRole === role ? null : role;
    if (this.selectedRole) this.record('ROLE_SELECTED', { role: this.selectedRole });
    return action(true, 'OK');
  }

  /** Compatibility alias for the previous card-selection naming. */
  public selectDeploymentRole(role: GameplayRole): Readonly<SideAssaultActionResult> {
    return this.selectRole(role);
  }

  public selectRoute(routeId: SideAssaultRouteId): Readonly<SideAssaultActionResult> {
    if (this.phase === 'RESULT') return action(false, 'NOT_ACTIVE');
    if (!this.isRouteId(routeId)) return action(false, 'INVALID_ROUTE');
    this.selectedRoute = this.selectedRoute === routeId ? null : routeId;
    if (this.selectedRoute) this.record('ROUTE_SELECTED', { routeId: this.selectedRoute }, undefined, undefined, this.selectedRoute);
    return action(true, 'OK');
  }

  public sortie(routeOverride?: SideAssaultRouteId): Readonly<SideAssaultActionResult> {
    if (this.phase !== 'COMBAT') return action(false, 'NOT_COMBAT');
    const routeId = routeOverride ?? this.selectedRoute;
    if (!routeId) return action(false, 'NO_ROUTE_SELECTED');
    if (!this.isRouteId(routeId)) return action(false, 'INVALID_ROUTE');
    if (!this.selectedRole) return action(false, 'NO_ROLE_SELECTED');
    const roster = this.remainingRoster().find((entry) => entry.role === this.selectedRole);
    if (!roster) return action(false, 'ROLE_EXHAUSTED');
    const spawn = this.nextSortieSlot(routeId);
    const camp = this.map.binding.sortieCamps[routeId];
    const squad = createSquad('BLUE', roster, spawn, spawn);
    if (!this.control.systemSpawnSquad(squad)) return action(false, 'NO_SQUAD_ACCEPTED');

    const task: MutableTaskState = {
      squadId: squad.squadId,
      command: 'ADVANCE',
      routeId,
      targetRouteId: null,
      stageIndex: 0,
      movementPlan: [],
      movementIndex: 0,
      currentConnectorId: null,
      targetStructureId: 'CORE_01',
      rallyPoint: null,
      stationId: null,
      station: null,
      stationFormationLayer: null,
      status: 'ROUTING',
      structureHitCount: 0,
      temporaryTargetSquadId: null,
      pursuitOrigin: null,
      pursuitTicks: 0,
      returnAnchor: null,
      reacquireBlockedTargetSquadId: null,
      laneOffset: this.laneOffsetForSquad(squad.squadId),
    };
    this.tasks.set(squad.squadId, task);
    this.deployedPlayerSquadIds.add(squad.squadId);
    this.planToStructure(task, 'CORE_01');
    this.issueNextMovementStep(task);
    this.record('SORTIE', {
      role: squad.role,
      routeId,
      campId: camp.id,
      spawn: clonePoint(spawn),
      command: 'ADVANCE',
      targetStructureId: 'CORE_01',
    }, squad.squadId, 'CORE_01', routeId);
    if (!this.remainingRoster().some((entry) => entry.role === this.selectedRole)) this.selectedRole = null;
    return action(true, 'OK', squad.squadId, 1);
  }

  public issueCommand(request: Readonly<SideAssaultCommandRequest>): Readonly<SideAssaultActionResult> {
    if (this.phase !== 'COMBAT') return this.commandResult(request.kind, false, 'NOT_ACTIVE');
    const living = this.livingPlayerSquads();
    if (living.length === 0) return this.commandResult(request.kind, false, 'NO_SORTIED_SQUADS');
    if (request.kind === 'ATTACK_TOWER' && this.structure('TOWER_01').status === 'DESTROYED') {
      return this.commandResult(request.kind, false, 'TARGET_DESTROYED');
    }
    if (request.kind === 'ADVANCE' && this.structure('CORE_01').status === 'DESTROYED') {
      return this.commandResult(request.kind, false, 'TARGET_DESTROYED');
    }
    if (request.kind === 'TURN' && (!request.routeId || !this.isRouteId(request.routeId))) {
      return this.commandResult(request.kind, false, 'INVALID_ROUTE');
    }
    if (request.kind === 'RALLY') {
      if (this.rallyRemaining === 0) return this.commandResult(request.kind, false, 'RALLY_ALREADY_USED');
      if (request.point && !isFinitePoint(request.point)) {
        return this.commandResult(request.kind, false, 'INVALID_RALLY_POINT');
      }
    }

    let accepted = 0;
    const snapshot = this.control.getSnapshot();
    const livingById = new Map(snapshot.squads.filter((squad) => squad.alive).map((squad) => [squad.squadId, squad] as const));
    const orderedTasks = [...this.tasks.values()].sort((left, right) => left.squadId.localeCompare(right.squadId));
    for (const task of orderedTasks) {
      const squad = livingById.get(task.squadId);
      if (!squad || squad.faction !== 'BLUE') continue;
      let applied = false;
      switch (request.kind) {
        case 'ADVANCE':
          this.releaseStation(task, 'COMMAND_ADVANCE');
          task.command = 'ADVANCE';
          this.planToStructure(task, 'CORE_01');
          this.issueNextMovementStep(task);
          applied = true;
          break;
        case 'ATTACK_TOWER':
          this.releaseStation(task, 'COMMAND_ATTACK_TOWER');
          task.command = 'ATTACK_TOWER';
          this.planToStructure(task, 'TOWER_01');
          this.issueNextMovementStep(task);
          applied = true;
          break;
        case 'RALLY': {
          const rallyPoint = request.point
            ? clonePoint(request.point)
            : clonePoint(this.defaultRallyPoint(task.routeId));
          if (!isGroundPointWalkable(this.map.navigation, rallyPoint, G1_ROLE_DEFINITIONS[squad.role].radius)
            || findGroundPath(this.map.navigation, squad.position, rallyPoint, G1_ROLE_DEFINITIONS[squad.role].radius).length === 0) {
            break;
          }
          this.releaseStation(task, 'COMMAND_RALLY');
          this.resetTaskEngagement(task);
          task.command = 'RALLY';
          task.targetStructureId = null;
          task.rallyPoint = rallyPoint;
          task.targetRouteId = null;
          task.movementPlan = [{
            point: rallyPoint,
            connectorId: 'RALLY_DIRECT',
            arrivalStageIndex: null,
            switchRouteId: null,
          }];
          task.movementIndex = 0;
          task.currentConnectorId = null;
          task.status = 'RALLYING';
          this.issueNextMovementStep(task);
          applied = true;
          break;
        }
        case 'TURN':
          applied = this.planTurn(task, request.routeId!);
          if (applied) this.issueNextMovementStep(task);
          break;
        case 'RETREAT':
          this.releaseStation(task, 'COMMAND_RETREAT');
          this.resetTaskEngagement(task);
          task.command = 'RETREAT';
          task.targetStructureId = null;
          task.rallyPoint = clonePoint(squad.rally);
          task.targetRouteId = null;
          task.movementPlan = [];
          task.movementIndex = 0;
          task.currentConnectorId = null;
          task.status = 'RETREATING';
          this.playerPort.issue(this.nextCommandId('retreat'), { kind: 'RETREAT', squadId: task.squadId });
          applied = true;
          break;
      }
      if (applied) accepted += 1;
    }
    if (accepted === 0) {
      const reason = request.kind === 'RALLY' ? 'INVALID_RALLY_POINT' : 'NO_SQUAD_ACCEPTED';
      return this.commandResult(request.kind, false, reason, 0);
    }
    if (request.kind === 'RALLY') this.rallyRemaining = 0;
    this.record('COMMAND', {
      command: request.kind,
      routeId: request.routeId ?? null,
      point: request.point ? clonePoint(request.point) : null,
      acceptedSquadCount: accepted,
      coreAttackAllowedWhileTowerActive: request.kind === 'ADVANCE'
        ? this.structure('TOWER_01').status === 'ACTIVE'
        : undefined,
    }, undefined, request.kind === 'ATTACK_TOWER' ? 'TOWER_01' : request.kind === 'ADVANCE' ? 'CORE_01' : undefined, request.routeId);
    return this.commandResult(request.kind, true, 'OK', accepted);
  }

  public step(dt: number = SIDE_ASSAULT_FIXED_STEP_SECONDS): void {
    if (Math.abs(dt - SIDE_ASSAULT_FIXED_STEP_SECONDS) > Number.EPSILON) {
      throw new RangeError('SideAssaultRuntime requires a fixed 50ms step.');
    }
    if (this.phase === 'RESULT') return;
    this.tick += 1;
    this.snapshotSequence += 1;
    if (this.phase === 'PREPARATION') {
      this.preparationTicks += 1;
      if (this.preparationTicks >= this.secondsToTicks(this.config.preparationSeconds)) this.startCombat();
      return;
    }

    this.combatTicks += 1;
    this.decrementCooldowns();
    this.settleDueTowerProjectiles();
    const before = this.control.getSnapshot();
    this.releaseDeadStations(before);
    const strikes = this.collectStructureStrikeIntents(before);
    this.control.step(dt);
    const after = this.control.getSnapshot();
    this.recordSquadDamageDiff(before, after);
    this.applyStructureStrikes(strikes);
    this.redirectDestroyedTowerTasks();
    this.updateTasks();
    this.updateDefenders();
    this.updateTowerAttack();
    this.control.drainCommandResults();
    this.evaluateResult();
  }

  public getSnapshot(): Readonly<SideAssaultSnapshot> {
    const control = this.control.getSnapshot();
    return deepFreeze({
      modeId: SIDE_ASSAULT_MODE_ID,
      configId: this.config.configId,
      configVersion: this.config.configVersion,
      rulesBuildId: SIDE_ASSAULT_RULES_BUILD_ID,
      rulesBuildHash: SIDE_ASSAULT_RULES_BUILD_HASH,
      matchId: this.matchId,
      snapshotSequence: this.snapshotSequence,
      mapId: this.map.binding.mapId,
      layoutId: this.map.binding.layoutId,
      mapLayoutVersion: this.map.binding.mapLayoutVersion,
      contentHash: this.map.binding.contentHash,
      mapHash: this.map.binding.contentHash,
      tick: this.tick,
      fixedStepSeconds: SIDE_ASSAULT_FIXED_STEP_SECONDS,
      phase: this.phase,
      preparationElapsedSeconds: this.ticksToSeconds(this.preparationTicks),
      preparationRemainingSeconds: this.phase === 'PREPARATION'
        ? Math.max(0, this.config.preparationSeconds - this.ticksToSeconds(this.preparationTicks))
        : 0,
      combatElapsedSeconds: this.ticksToSeconds(this.combatTicks),
      combatRemainingSeconds: Math.max(0, this.config.combatSeconds - this.ticksToSeconds(this.combatTicks)),
      playerFaction: 'BLUE',
      defenderFaction: 'RED',
      squads: control.squads.map(cloneSquad),
      structures: [...this.structures.values()].map(cloneStructure),
      tasks: [...this.tasks.values()]
        .sort((left, right) => left.squadId.localeCompare(right.squadId))
        .map((task) => this.cloneTask(task, control)),
      pendingProjectiles: [...this.pendingProjectiles.values()]
        .sort((left, right) => left.attackId.localeCompare(right.attackId))
        .map(cloneProjectile),
      reserveRoster: this.remainingRoster(),
      selectedRole: this.selectedRole,
      selectedRoute: this.selectedRoute,
      commandState: {
        lastCommand: this.lastCommand,
        lastAccepted: this.lastCommandAccepted,
        lastReason: this.lastCommandReason,
        rallyRemaining: this.rallyRemaining,
        allowedCommands: this.allowedCommands(),
      },
      result: this.result ? { ...this.result } : null,
    });
  }

  public getPresentationSnapshot(): Readonly<SideAssaultPresentationSnapshot> {
    const snapshot = this.getSnapshot();
    const visibleEnemies = visibleEnemySquads(
      snapshot.squads,
      'BLUE',
      this.map.navigation,
      [],
      { requireLineOfSight: true },
    );
    const visibleIds = new Set([
      ...snapshot.squads.filter((squad) => squad.faction === 'BLUE').map((squad) => squad.squadId),
      ...visibleEnemies.map((squad) => squad.squadId),
    ]);
    const visibleSquads = snapshot.squads.filter((squad) => visibleIds.has(squad.squadId));
    const taskBySquad = new Map(snapshot.tasks.map((task) => [task.squadId, task] as const));
    const visibleSquadById = new Map(visibleSquads.map((squad) => [squad.squadId, squad] as const));
    const units = visibleSquads.flatMap((squad) => squad.memberIds.map(
      (unitId, formationIndex): SideAssaultPresentationUnit => {
        const task = taskBySquad.get(squad.squadId);
        return {
          unitId,
          squadId: squad.squadId,
          formationIndex,
          faction: squad.faction,
          role: squad.role,
          position2D: clonePoint(squad.position),
          alive: squad.alive,
          hp: squad.hp,
          maxHp: squad.maxHp,
          order: squad.order,
          visible: true,
          routeId: task?.routeId ?? null,
          task: task?.command ?? null,
          facing: squadFacing(squad, visibleSquadById),
          animationIntent: squadAnimationIntent(squad),
        };
      },
    ));
    const entities: SideAssaultPresentationEntity[] = [
      ...snapshot.squads.map((squad) => {
        const task = taskBySquad.get(squad.squadId);
        return {
          id: squad.squadId,
          kind: 'SQUAD' as const,
          teamId: squad.faction,
          roleId: squad.role,
          x: squad.position.x,
          y: squad.position.y,
          hp: squad.hp,
          maxHp: squad.maxHp,
          alive: squad.alive,
          status: squad.order,
          routeId: task?.routeId ?? null,
          task: task?.command ?? null,
        };
      }),
      ...snapshot.structures.map((structure) => ({
        id: structure.structureId,
        kind: 'STRUCTURE' as const,
        teamId: 'RED' as const,
        roleId: null,
        x: structure.position.x,
        y: structure.position.y,
        hp: structure.hp,
        maxHp: structure.maxHp,
        alive: structure.status === 'ACTIVE',
        status: structure.status,
        routeId: null,
        task: null,
      })),
    ];
    const primaryTask = snapshot.tasks.find((task) => snapshot.squads.some((squad) =>
      squad.squadId === task.squadId && squad.alive)) ?? snapshot.tasks[0] ?? null;
    return deepFreeze({
      ...snapshot,
      protocolVersion: 1 as const,
      coordinateContract: structuredClone(this.map.binding.coordinateMapping),
      phaseTimer: phaseTimer(snapshot, this.config),
      combatTimer: {
        elapsedSeconds: snapshot.combatElapsedSeconds,
        remainingSeconds: snapshot.combatRemainingSeconds,
      },
      aiFaction: 'RED' as const,
      activeDeploymentZones: [] as const,
      remainingDeploymentRoster: snapshot.reserveRoster.map((entry) => ({ ...entry })),
      units,
      visibleEnemyUnits: units.filter((unit) => unit.faction === 'RED'),
      routes: ROUTE_IDS.map((routeId) => structuredClone(this.map.binding.routes[routeId])),
      crossConnectors: this.map.binding.crossConnectors.map((connector) => structuredClone(connector)),
      selectedRoleId: snapshot.selectedRole,
      rally: {
        mode: 'IDLE' as const,
        remaining: snapshot.commandState.rallyRemaining,
        selectableTargets: snapshot.structures
          .filter((structure) => structure.status === 'ACTIVE')
          .map((structure) => structure.structureId),
        squadTasks: snapshot.tasks.map((task) => structuredClone(task)),
      },
      clockSec: snapshot.phase === 'PREPARATION'
        ? snapshot.preparationElapsedSeconds
        : snapshot.combatElapsedSeconds,
      roleId: snapshot.selectedRole,
      playerUnitId: snapshot.squads.find((squad) => squad.faction === 'BLUE' && squad.alive)?.squadId ?? null,
      isDeployed: snapshot.tasks.length > 0,
      statusText: this.statusText(snapshot),
      objectiveText: this.objectiveText(primaryTask),
      winnerId: snapshot.result ? (snapshot.result.reason === 'CORE_DESTROYED' ? 'BLUE' : 'RED') : null,
      entities,
      events: this.events.slice(-32).map(cloneEvent),
      routeId: primaryTask?.routeId ?? snapshot.selectedRoute,
      currentRoute: primaryTask?.routeId ?? snapshot.selectedRoute,
      targetRoute: primaryTask?.targetRouteId ?? null,
      task: primaryTask?.command ?? null,
    });
  }

  public getEvents(afterSequence = 0): Readonly<{
    matchId: string;
    afterSequence: number;
    latestSequence: number;
    oldestAvailableSequence: number;
    hasGap: boolean;
    events: readonly Readonly<SideAssaultEvent>[];
  }> {
    if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) {
      throw new RangeError('afterSequence must be a non-negative safe integer.');
    }
    const oldestAvailableSequence = this.events[0]?.sequence ?? this.eventSequence + 1;
    return deepFreeze({
      matchId: this.matchId,
      afterSequence,
      latestSequence: this.eventSequence,
      oldestAvailableSequence,
      hasGap: afterSequence > 0 && afterSequence < oldestAvailableSequence - 1,
      events: this.events.filter((event) => event.sequence > afterSequence).map(cloneEvent),
    });
  }

  public getMapBinding(): Readonly<SideAssaultMapBindingDefinition> {
    return this.map.binding;
  }

  private createMatch(): void {
    this.matchSequence += 1;
    this.matchId = `side-assault-${Date.now().toString(36)}-${this.matchSequence}`;
    this.phase = 'PREPARATION';
    this.tick = 0;
    this.preparationTicks = 0;
    this.combatTicks = 0;
    this.snapshotSequence = 0;
    this.eventSequence = 0;
    this.commandSequence = 0;
    this.projectileSequence = 0;
    this.selectedRole = null;
    this.selectedRoute = null;
    this.rallyRemaining = 1;
    this.towerCooldownTicks = 0;
    this.towerTargetSquadId = null;
    this.result = null;
    this.lastCommand = null;
    this.lastCommandAccepted = null;
    this.lastCommandReason = null;
    this.tasks.clear();
    this.defenderPlans.clear();
    this.deployedPlayerSquadIds.clear();
    this.structureCooldownTicks.clear();
    this.stationReservations.clear();
    this.squadStationReservations.clear();
    this.pendingProjectiles.clear();
    this.events.splice(0, this.events.length);
    this.structures.clear();
    this.structures.set('TOWER_01', {
      structureId: 'TOWER_01',
      hp: this.config.tower.maxHp,
      maxHp: this.config.tower.maxHp,
      status: 'ACTIVE',
      position: clonePoint(this.map.binding.structures.TOWER_01.center),
    });
    this.structures.set('CORE_01', {
      structureId: 'CORE_01',
      hp: this.config.core.maxHp,
      maxHp: this.config.core.maxHp,
      status: 'ACTIVE',
      position: clonePoint(this.map.binding.structures.CORE_01.center),
    });
    const fixture = this.createControlFixture();
    this.control = new ControlSimulation(fixture, {
      combatDamageMultiplier: this.config.ordinaryDamageMultiplier,
    });
    this.playerPort = this.control.createCommandPort(PLAYER_ACTOR_ID);
    this.defenderPort = this.control.createCommandPort(DEFENDER_ACTOR_ID);
    for (const squad of fixture.initialSquads) {
      this.defenderPlans.set(squad.squadId, {
        squadId: squad.squadId,
        home: clonePoint(squad.rally),
        temporaryTargetSquadId: null,
        pursuitOrigin: null,
        pursuitTicks: 0,
        returning: false,
      });
    }
    this.record('PHASE_CHANGED', { phase: 'PREPARATION' });
  }

  private createControlFixture(): ControlSimulationFixture {
    const front = this.map.binding.defenderAnchors.GARRISON_FRONT;
    const core = this.map.binding.defenderAnchors.GARRISON_CORE;
    const reserve = this.map.binding.defenderAnchors.RESERVE_ANCHOR;
    const defenders: SquadState[] = [
      createSquad('RED', { squadId: 'red-infantry-front', role: 'infantry' }, front, front),
      createSquad('RED', { squadId: 'red-shield-core', role: 'shield' }, core, core),
      createSquad('RED', { squadId: 'red-spearman-reserve', role: 'spearman' },
        this.nearbyWalkable(reserve, { x: -14, y: -10 }, 'spearman'), reserve),
      createSquad('RED', { squadId: 'red-archer-reserve', role: 'archer' },
        this.nearbyWalkable(reserve, { x: 14, y: 10 }, 'archer'), reserve),
    ];
    return {
      id: `${SIDE_ASSAULT_MODE_ID}_CONTROL_FIXTURE`,
      label: 'NO328 Side Assault S0 Control Fixture',
      fixedStepSeconds: SIDE_ASSAULT_FIXED_STEP_SECONDS,
      map: this.map.navigation,
      actors: [
        { actorId: PLAYER_ACTOR_ID, faction: 'BLUE' },
        { actorId: DEFENDER_ACTOR_ID, faction: 'RED' },
      ],
      commandPointConfig: {
        BLUE: { initial: 0, max: 0 },
        RED: { initial: 0, max: 0 },
      },
      initialSquads: defenders,
    };
  }

  private startCombat(): void {
    if (this.phase !== 'PREPARATION') return;
    this.phase = 'COMBAT';
    for (const squad of this.control.getSnapshot().squads.filter((candidate) => candidate.faction === 'RED')) {
      this.defenderPort.issue(this.nextCommandId('defender-hold'), { kind: 'HOLD', squadId: squad.squadId });
    }
    this.record('PHASE_CHANGED', { phase: 'COMBAT' });
  }

  private planToStructure(task: MutableTaskState, structureId: SideAssaultStructureId): void {
    this.resetTaskEngagement(task);
    task.targetStructureId = structureId;
    task.rallyPoint = null;
    task.targetRouteId = null;
    task.stationId = null;
    task.station = null;
    task.stationFormationLayer = null;
    const route = this.map.binding.routes[task.routeId];
    const targetKind = structureId === 'TOWER_01' ? 'TOWER' : 'CORE';
    const targetIndex = route.stages.findIndex((stage) => stage.kind === targetKind);
    if (targetIndex < 0) throw new Error(`${task.routeId} is missing ${targetKind} stage.`);
    task.movementPlan = this.buildRouteMovementPlan(route, task.stageIndex, targetIndex, task.squadId);
    task.movementIndex = 0;
    task.currentConnectorId = null;
    task.status = 'ROUTING';
  }

  private planTurn(task: MutableTaskState, targetRouteId: SideAssaultRouteId): boolean {
    if (targetRouteId === task.routeId && task.targetRouteId === null) return false;
    const connector = this.map.binding.crossConnectors.find((candidate) =>
      candidate.fromRouteId === task.routeId && candidate.toRouteId === targetRouteId);
    if (!connector) return false;
    const currentRoute = this.map.binding.routes[task.routeId];
    const fromStageIndex = currentRoute.stages.findIndex((stage) => stage.id === connector.fromStageId);
    const targetRoute = this.map.binding.routes[targetRouteId];
    const targetStageIndex = targetRoute.stages.findIndex((stage) => stage.id === connector.toStageId);
    if (fromStageIndex < 0 || targetStageIndex < 0) return false;
    this.releaseStation(task, 'COMMAND_TURN');
    this.resetTaskEngagement(task);
    const approachSteps = this.buildRouteMovementPlan(
      currentRoute,
      task.stageIndex,
      fromStageIndex,
      task.squadId,
    );
    if (approachSteps.length === 0) {
      approachSteps.push({
        point: this.laneAdjustedPoint(task.squadId, currentRoute.stages[fromStageIndex].anchor, false),
        connectorId: currentRoute.connectors[Math.max(0, fromStageIndex - 1)]?.id ?? connector.id,
        arrivalStageIndex: fromStageIndex,
        switchRouteId: null,
      });
    }
    const crossSteps: MovementStep[] = [
      ...connector.waypoints.map((point) => ({
        point: this.laneAdjustedPoint(task.squadId, point, true),
        connectorId: connector.id,
        arrivalStageIndex: null,
        switchRouteId: null,
      })),
      {
        point: this.laneAdjustedPoint(task.squadId, targetRoute.stages[targetStageIndex].anchor, true),
        connectorId: connector.id,
        arrivalStageIndex: targetStageIndex,
        switchRouteId: targetRouteId,
      },
    ];
    const targetStructureId = task.targetStructureId ?? 'CORE_01';
    const targetKind = targetStructureId === 'TOWER_01' ? 'TOWER' : 'CORE';
    const objectiveIndex = targetRoute.stages.findIndex((stage) => stage.kind === targetKind);
    const continuation = objectiveIndex >= 0
      ? this.buildRouteMovementPlan(targetRoute, targetStageIndex, objectiveIndex, task.squadId)
      : [];
    task.command = 'TURN';
    task.targetStructureId = targetStructureId;
    task.rallyPoint = null;
    task.targetRouteId = targetRouteId;
    task.movementPlan = [...approachSteps, ...crossSteps, ...continuation];
    task.movementIndex = 0;
    task.currentConnectorId = null;
    task.stationId = null;
    task.station = null;
    task.stationFormationLayer = null;
    task.status = 'ROUTING';
    return true;
  }

  private buildRouteMovementPlan(
    route: Readonly<SideAssaultRouteDefinition>,
    fromStageIndex: number,
    toStageIndex: number,
    squadId: string,
  ): MovementStep[] {
    const steps: MovementStep[] = [];
    if (fromStageIndex < toStageIndex) {
      for (let index = fromStageIndex; index < toStageIndex; index += 1) {
        const connector = route.connectors[index];
        steps.push(...this.connectorSteps(connector, index + 1, route.stages[index + 1].anchor, false, squadId));
      }
    } else if (fromStageIndex > toStageIndex) {
      for (let index = fromStageIndex - 1; index >= toStageIndex; index -= 1) {
        const connector = route.connectors[index];
        steps.push(...this.connectorSteps(connector, index, route.stages[index].anchor, true, squadId));
      }
    }
    return steps;
  }

  private connectorSteps(
    connector: Readonly<SideAssaultRouteConnectorDefinition>,
    arrivalStageIndex: number,
    arrival: Readonly<Point>,
    reverse: boolean,
    squadId: string,
  ): MovementStep[] {
    const waypoints = reverse ? [...connector.waypoints].reverse() : connector.waypoints;
    return [
      ...waypoints.map((point) => ({
        point: this.laneAdjustedPoint(squadId, point, false),
        connectorId: connector.id,
        arrivalStageIndex: null,
        switchRouteId: null,
      })),
      {
        point: this.laneAdjustedPoint(squadId, arrival, false),
        connectorId: connector.id,
        arrivalStageIndex,
        switchRouteId: null,
      },
    ];
  }

  private issueNextMovementStep(task: MutableTaskState): void {
    const step = task.movementPlan[task.movementIndex];
    if (!step) {
      task.currentConnectorId = null;
      if (task.targetStructureId) {
        task.status = 'WAITING_FOR_FRONTAGE';
        this.ensureStructureAssignments(task.targetStructureId);
      } else if (task.command === 'RALLY') {
        task.status = 'HOLDING';
        this.issueHold(task.squadId, 'rally-arrived');
      }
      return;
    }
    if (task.currentConnectorId !== step.connectorId) {
      this.record('ROUTE_CONNECTOR_ENTERED', {
        connectorId: step.connectorId,
        waypointIndex: task.movementIndex,
        target: clonePoint(step.point),
      }, task.squadId, task.targetStructureId ?? undefined, task.targetRouteId ?? task.routeId);
    }
    task.currentConnectorId = step.connectorId;
    this.playerPort.issue(this.nextCommandId('route-move'), {
      kind: 'MOVE',
      squadId: task.squadId,
      target: clonePoint(step.point),
    });
  }

  private updateTasks(): void {
    const snapshot = this.control.getSnapshot();
    for (const task of [...this.tasks.values()].sort((left, right) => left.squadId.localeCompare(right.squadId))) {
      const squad = snapshot.squads.find((candidate) => candidate.squadId === task.squadId);
      if (!squad?.alive) {
        this.releaseStation(task, 'SQUAD_DIED');
        continue;
      }
      if (this.updateTaskEngagement(task, squad, snapshot)) continue;
      if (task.status === 'RETREATING') {
        if (pointDistance(squad.position, squad.rally) <= ARRIVAL_EPSILON && squad.order === 'IDLE') {
          task.status = 'HOLDING';
          task.command = 'HOLD';
          this.issueHold(task.squadId, 'retreat-arrived');
        }
        continue;
      }
      if (task.station) {
        if (pointDistance(squad.position, task.station) <= ARRIVAL_EPSILON) {
          task.status = 'AT_FRONTAGE';
          if (squad.order !== 'HOLDING') this.issueHold(task.squadId, 'frontage-arrived');
        }
        continue;
      }
      const step = task.movementPlan[task.movementIndex];
      if (step && pointDistance(squad.position, step.point) <= ARRIVAL_EPSILON && squad.order === 'IDLE') {
        if (step.switchRouteId) {
          task.routeId = step.switchRouteId;
          task.targetRouteId = null;
        }
        if (step.arrivalStageIndex !== null) {
          task.stageIndex = step.arrivalStageIndex;
          task.reacquireBlockedTargetSquadId = null;
          const stage = this.map.binding.routes[task.routeId].stages[task.stageIndex];
          this.record('ROUTE_STAGE_REACHED', {
            stageId: stage.id,
            stageKind: stage.kind,
            stageIndex: task.stageIndex,
          }, task.squadId, task.targetStructureId ?? undefined, task.routeId);
        }
        task.movementIndex += 1;
        task.currentConnectorId = null;
        this.issueNextMovementStep(task);
      } else if (!step && task.targetStructureId) {
        this.ensureStructureAssignments(task.targetStructureId);
      }
    }
  }

  private updateTaskEngagement(
    task: MutableTaskState,
    squad: Readonly<SquadState>,
    snapshot: Readonly<VillageControlState>,
  ): boolean {
    if (task.command === 'RALLY' || task.command === 'RETREAT') return false;
    if (task.returnAnchor) {
      if (pointDistance(squad.position, task.returnAnchor) <= ARRIVAL_EPSILON && squad.order === 'IDLE') {
        task.returnAnchor = null;
        task.pursuitOrigin = null;
        task.pursuitTicks = 0;
        task.status = task.station ? 'AT_FRONTAGE' : 'ROUTING';
        return false;
      }
      if (squad.order === 'IDLE' || squad.order === 'HOLDING') {
        this.playerPort.issue(this.nextCommandId('return-to-route'), {
          kind: 'MOVE',
          squadId: squad.squadId,
          target: clonePoint(task.returnAnchor),
        });
      }
      task.status = 'RETURNING_TO_ROUTE';
      return true;
    }
    if (task.temporaryTargetSquadId) {
      const target = snapshot.squads.find((candidate) => candidate.squadId === task.temporaryTargetSquadId);
      task.pursuitTicks += 1;
      const pursuitDistance = task.pursuitOrigin
        ? pointDistance(squad.position, task.pursuitOrigin)
        : 0;
      if (!target?.alive
        || task.pursuitTicks >= this.config.pursuit.maxTicks
        || pursuitDistance >= this.config.pursuit.maxDistanceFromOrigin) {
        const completedTargetId = task.temporaryTargetSquadId;
        task.temporaryTargetSquadId = null;
        task.reacquireBlockedTargetSquadId = target?.alive ? completedTargetId : null;
        task.returnAnchor = task.station
          ? clonePoint(task.station)
          : clonePoint(task.movementPlan[task.movementIndex]?.point
            ?? this.map.binding.routes[task.routeId].stages[task.stageIndex].anchor);
        task.status = 'RETURNING_TO_ROUTE';
        this.playerPort.issue(this.nextCommandId('return-to-route'), {
          kind: 'MOVE',
          squadId: squad.squadId,
          target: clonePoint(task.returnAnchor),
        });
        return true;
      }
      if (squad.order !== 'ATTACKING') {
        this.playerPort.issue(this.nextCommandId('local-engagement'), {
          kind: 'ATTACK',
          squadId: squad.squadId,
          targetSquadId: target.squadId,
        });
      }
      task.status = 'PURSUING';
      return true;
    }

    const visibleEnemyIds = new Set(visibleEnemySquads(
      snapshot.squads,
      'BLUE',
      this.map.navigation,
      [],
      { requireLineOfSight: true },
    ).map((enemy) => enemy.squadId));
    const target = snapshot.squads
      .filter((candidate) => candidate.alive
        && candidate.faction === 'RED'
        && visibleEnemyIds.has(candidate.squadId)
        && candidate.squadId !== task.reacquireBlockedTargetSquadId
        && pointDistance(squad.position, candidate.position) <= LOCAL_RESPONSE_RADIUS)
      .sort((left, right) => pointDistance(squad.position, left.position)
        - pointDistance(squad.position, right.position)
        || left.squadId.localeCompare(right.squadId))[0];
    if (!target) return false;
    task.temporaryTargetSquadId = target.squadId;
    task.pursuitOrigin = clonePoint(squad.position);
    task.pursuitTicks = 0;
    task.status = 'PURSUING';
    this.playerPort.issue(this.nextCommandId('local-engagement'), {
      kind: 'ATTACK',
      squadId: squad.squadId,
      targetSquadId: target.squadId,
    });
    this.record('ATTACK_STARTED', {
      sourceKind: 'SQUAD',
      source: 'bounded-local-engagement',
      targetSquadId: target.squadId,
      pursuitMaxTicks: this.config.pursuit.maxTicks,
      pursuitMaxDistance: this.config.pursuit.maxDistanceFromOrigin,
    }, squad.squadId, undefined, task.routeId, undefined, target.squadId);
    return true;
  }

  private updateDefenders(): void {
    const snapshot = this.control.getSnapshot();
    const visiblePlayerIds = new Set(visibleEnemySquads(
      snapshot.squads,
      'RED',
      this.map.navigation,
      [],
      { requireLineOfSight: true },
    ).map((enemy) => enemy.squadId));
    for (const plan of [...this.defenderPlans.values()].sort((left, right) =>
      left.squadId.localeCompare(right.squadId))) {
      const squad = snapshot.squads.find((candidate) => candidate.squadId === plan.squadId);
      if (!squad?.alive) continue;
      if (plan.returning) {
        if (pointDistance(squad.position, plan.home) <= ARRIVAL_EPSILON && squad.order === 'IDLE') {
          plan.returning = false;
          plan.temporaryTargetSquadId = null;
          plan.pursuitOrigin = null;
          plan.pursuitTicks = 0;
          this.defenderPort.issue(this.nextCommandId('defender-hold'), { kind: 'HOLD', squadId: squad.squadId });
        } else if (squad.order === 'IDLE' || squad.order === 'HOLDING') {
          this.defenderPort.issue(this.nextCommandId('defender-return'), {
            kind: 'MOVE',
            squadId: squad.squadId,
            target: clonePoint(plan.home),
          });
        }
        continue;
      }
      if (plan.temporaryTargetSquadId) {
        const target = snapshot.squads.find((candidate) => candidate.squadId === plan.temporaryTargetSquadId);
        plan.pursuitTicks += 1;
        const pursuitDistance = plan.pursuitOrigin ? pointDistance(squad.position, plan.pursuitOrigin) : 0;
        if (!target?.alive
          || plan.pursuitTicks >= this.config.pursuit.maxTicks
          || pursuitDistance >= this.config.pursuit.maxDistanceFromOrigin) {
          plan.returning = true;
          plan.temporaryTargetSquadId = null;
          this.defenderPort.issue(this.nextCommandId('defender-return'), {
            kind: 'MOVE',
            squadId: squad.squadId,
            target: clonePoint(plan.home),
          });
        } else if (squad.order !== 'ATTACKING') {
          this.defenderPort.issue(this.nextCommandId('defender-response'), {
            kind: 'ATTACK',
            squadId: squad.squadId,
            targetSquadId: target.squadId,
          });
        }
        continue;
      }
      const target = snapshot.squads
        .filter((candidate) => candidate.alive
          && candidate.faction === 'BLUE'
          && visiblePlayerIds.has(candidate.squadId)
          && pointDistance(squad.position, candidate.position) <= LOCAL_RESPONSE_RADIUS)
        .sort((left, right) => pointDistance(squad.position, left.position)
          - pointDistance(squad.position, right.position)
          || left.squadId.localeCompare(right.squadId))[0];
      if (!target) continue;
      plan.temporaryTargetSquadId = target.squadId;
      plan.pursuitOrigin = clonePoint(squad.position);
      plan.pursuitTicks = 0;
      this.defenderPort.issue(this.nextCommandId('defender-response'), {
        kind: 'ATTACK',
        squadId: squad.squadId,
        targetSquadId: target.squadId,
      });
      this.record('ATTACK_STARTED', {
        sourceKind: 'SQUAD',
        source: 'defender-local-response',
        targetSquadId: target.squadId,
      }, squad.squadId, undefined, undefined, undefined, target.squadId);
    }
  }

  private ensureStructureAssignments(structureId: SideAssaultStructureId): void {
    if (this.structure(structureId).status !== 'ACTIVE') return;
    const snapshot = this.control.getSnapshot();
    const entries = [...this.tasks.values()]
      .filter((task) => task.targetStructureId === structureId
        && task.movementIndex >= task.movementPlan.length
        && task.status !== 'RETREATING')
      .map((task) => ({ task, squad: snapshot.squads.find((squad) => squad.squadId === task.squadId) }))
      .filter((entry): entry is { task: MutableTaskState; squad: Readonly<SquadState> } => Boolean(entry.squad?.alive))
      .sort((left, right) => (left.squad.role === 'archer' ? 1 : 0) - (right.squad.role === 'archer' ? 1 : 0)
        || left.squad.squadId.localeCompare(right.squad.squadId));
    for (const { task, squad } of entries) {
      if (task.stationId) continue;
      const geometry = this.orderedStationGeometry(squad, structureId);
      const candidate = geometry.find((entry) => this.stationAvailable(entry, squad)
        && (pointDistance(squad.position, entry.position) <= ARRIVAL_EPSILON
          || findGroundPath(this.map.navigation, squad.position, entry.position, G1_ROLE_DEFINITIONS[squad.role].radius).length > 0));
      if (!candidate) {
        task.status = 'WAITING_FOR_FRONTAGE';
        if (squad.order !== 'HOLDING') this.issueHold(task.squadId, 'frontage-wait');
        continue;
      }
      const reservation: StationReservation = {
        ...candidate,
        position: clonePoint(candidate.position),
        squadId: squad.squadId,
        role: squad.role,
      };
      this.stationReservations.set(candidate.candidateId, reservation);
      this.squadStationReservations.set(squad.squadId, reservation);
      task.stationId = candidate.candidateId;
      task.station = clonePoint(candidate.position);
      task.stationFormationLayer = candidate.formationLayer;
      task.status = 'ROUTING';
      this.playerPort.issue(this.nextCommandId('frontage'), {
        kind: 'MOVE',
        squadId: squad.squadId,
        target: clonePoint(candidate.position),
      });
      this.record('STRUCTURE_STATION_ASSIGNED', {
        candidateId: candidate.candidateId,
        role: squad.role,
        band: candidate.band,
        formationLayer: candidate.formationLayer,
        position: clonePoint(candidate.position),
        frontageContract: 'BREAKTHROUGH_R5_DERIVATIVE',
      }, squad.squadId, structureId, task.routeId);
    }
  }

  private orderedStationGeometry(
    squad: Readonly<SquadState>,
    structureId: SideAssaultStructureId,
  ): StationGeometry[] {
    const geometry = [...this.stationGeometry(squad.role, structureId)];
    const role = G1_ROLE_DEFINITIONS[squad.role];
    const exclusionCounts = new Map<string, number>();
    if (squad.role !== 'archer') {
      for (const candidate of geometry) {
        exclusionCounts.set(candidate.candidateId, geometry.filter((other) =>
          other.candidateId !== candidate.candidateId
          && pointDistance(candidate.position, other.position) < role.radius * 2 + OCCUPANCY_PADDING).length);
      }
    }
    return geometry.sort((left, right) => left.preference - right.preference
      || (exclusionCounts.get(left.candidateId) ?? 0) - (exclusionCounts.get(right.candidateId) ?? 0)
      || pointDistance(squad.position, left.position) - pointDistance(squad.position, right.position)
      || left.candidateId.localeCompare(right.candidateId));
  }

  private stationGeometry(
    roleId: GameplayRole,
    structureId: SideAssaultStructureId,
  ): readonly StationGeometry[] {
    const cacheKey = `${structureId}:${roleId}`;
    const cached = this.stationGeometryCache.get(cacheKey);
    if (cached) return cached;
    const role = G1_ROLE_DEFINITIONS[roleId];
    const structure = this.map.binding.structures[structureId];
    const band: StationGeometry['band'] = roleId === 'archer' ? 'RANGED' : 'MELEE';
    const deduplicated = new Map<string, StationGeometry>();
    structure.attackStations.forEach((seed, seedIndex) => {
      const boundary = this.closestStructureBoundaryPoint(structureId, seed);
      const rawOutward = { x: seed.x - boundary.x, y: seed.y - boundary.y };
      const fallbackOutward = { x: seed.x - structure.center.x, y: seed.y - structure.center.y };
      const outward = normalizedPoint(pointLength(rawOutward) > Number.EPSILON ? rawOutward : fallbackOutward);
      if (!outward) return;
      const tangent = { x: -outward.y, y: outward.x };
      const seedDepth = Math.max(role.radius, pointDistance(seed, boundary));
      const depths = roleId === 'archer'
        ? [Math.min(role.attackRange, role.attackRange * 0.72), Math.min(role.attackRange, role.attackRange * 0.55), seedDepth]
        : [seedDepth];
      depths.forEach((depth, depthIndex) => {
        for (const lateralStep of STATION_LATERAL_STEPS) {
          const position = {
            x: boundary.x + outward.x * depth + tangent.x * STATION_LATERAL_SPACING * lateralStep,
            y: boundary.y + outward.y * depth + tangent.y * STATION_LATERAL_SPACING * lateralStep,
          };
          if (!this.isLegalStructureAttackPosition(roleId, structureId, position)) continue;
          const positionKey = `${position.x.toFixed(4)},${position.y.toFixed(4)}`;
          if (deduplicated.has(positionKey)) continue;
          const lateralId = lateralStep < 0 ? `N${Math.abs(lateralStep)}` : `P${lateralStep}`;
          deduplicated.set(positionKey, {
            candidateId: `${structureId}:${band}:S${seedIndex}:D${depthIndex}:L${lateralId}`,
            structureId,
            position,
            band,
            formationLayer: roleId !== 'archer'
              ? 'MELEE_FRONT'
              : depthIndex < 2 ? 'RANGED_REAR' : 'RANGED_FRONT_FALLBACK',
            preference: depthIndex,
          });
        }
      });
    });
    const geometry = Object.freeze([...deduplicated.values()]
      .sort((left, right) => left.preference - right.preference || left.candidateId.localeCompare(right.candidateId))
      .map((candidate) => Object.freeze({ ...candidate, position: Object.freeze(clonePoint(candidate.position)) })));
    this.stationGeometryCache.set(cacheKey, geometry);
    return geometry;
  }

  private stationAvailable(candidate: Readonly<StationGeometry>, squad: Readonly<SquadState>): boolean {
    const role = G1_ROLE_DEFINITIONS[squad.role];
    return ![...this.stationReservations.values()].some((reservation) => {
      if (reservation.squadId === squad.squadId) return false;
      return reservation.candidateId === candidate.candidateId
        || pointDistance(candidate.position, reservation.position)
          < role.radius + G1_ROLE_DEFINITIONS[reservation.role].radius + OCCUPANCY_PADDING;
    });
  }

  private isLegalStructureAttackPosition(
    roleId: GameplayRole,
    structureId: SideAssaultStructureId,
    position: Readonly<Point>,
  ): boolean {
    const role = G1_ROLE_DEFINITIONS[roleId];
    if (!isGroundPointWalkable(this.map.navigation, position, role.radius)) return false;
    if (this.distanceFromStructureBoundary(structureId, position) > role.attackRange + 1e-6) return false;
    const boundaryTarget = this.structureBoundaryOrigin(structureId, position);
    return hasGroundLineOfSight(this.lineOfSightMap, position, boundaryTarget, 0);
  }

  private collectStructureStrikeIntents(snapshot: Readonly<VillageControlState>): StructureStrikeIntent[] {
    const intents: StructureStrikeIntent[] = [];
    for (const squad of snapshot.squads) {
      if (!squad.alive || squad.faction !== 'BLUE' || (this.structureCooldownTicks.get(squad.squadId) ?? 0) > 0) continue;
      const task = this.tasks.get(squad.squadId);
      if (!task?.targetStructureId || !task.station || task.status !== 'AT_FRONTAGE') continue;
      if (this.structure(task.targetStructureId).status !== 'ACTIVE') continue;
      const directThreat = snapshot.squads.some((candidate) => candidate.alive
        && candidate.faction !== squad.faction
        && canSquadAttack(squad, candidate, this.map.navigation));
      if (directThreat || !this.isAtAssignedStation(squad, task)) continue;
      intents.push({
        squadId: squad.squadId,
        structureId: task.targetStructureId,
        baseDamage: G1_ROLE_DEFINITIONS[squad.role].baseDamage,
      });
      this.structureCooldownTicks.set(
        squad.squadId,
        Math.max(1, Math.round(G1_ROLE_DEFINITIONS[squad.role].attackInterval / SIDE_ASSAULT_FIXED_STEP_SECONDS)),
      );
      this.record('ATTACK_STARTED', { sourceKind: 'SQUAD' }, squad.squadId, task.targetStructureId, task.routeId);
    }
    return intents;
  }

  private applyStructureStrikes(strikes: readonly StructureStrikeIntent[]): void {
    for (const strike of strikes) {
      const structure = this.structure(strike.structureId);
      if (structure.status !== 'ACTIVE') continue;
      const damage = resolveOrdinaryDamage(strike.baseDamage, this.config.ordinaryDamageMultiplier);
      const hpBefore = structure.hp;
      structure.hp = Math.max(0, structure.hp - damage.resolvedDamage);
      const task = this.tasks.get(strike.squadId);
      if (task) task.structureHitCount += 1;
      this.record('STRUCTURE_HIT', {
        baseDamage: damage.baseDamage,
        multiplier: damage.multiplier,
        damage: damage.resolvedDamage,
        hpBefore,
        hpAfter: structure.hp,
      }, strike.squadId, strike.structureId, task?.routeId);
      if (structure.hp <= 0) {
        structure.status = 'DESTROYED';
        this.record('STRUCTURE_DESTROYED', {}, strike.squadId, strike.structureId, task?.routeId);
        if (strike.structureId === 'TOWER_01') this.towerTargetSquadId = null;
      }
    }
  }

  private redirectDestroyedTowerTasks(): void {
    if (this.structure('TOWER_01').status !== 'DESTROYED') return;
    for (const task of [...this.tasks.values()].sort((left, right) => left.squadId.localeCompare(right.squadId))) {
      if (task.targetStructureId !== 'TOWER_01') continue;
      this.releaseStation(task, 'TARGET_DESTROYED');
      task.command = 'ADVANCE';
      this.planToStructure(task, 'CORE_01');
      this.issueNextMovementStep(task);
    }
  }

  private decrementCooldowns(): void {
    this.towerCooldownTicks = Math.max(0, this.towerCooldownTicks - 1);
    for (const [squadId, ticks] of this.structureCooldownTicks) {
      this.structureCooldownTicks.set(squadId, Math.max(0, ticks - 1));
    }
  }

  private updateTowerAttack(): void {
    const tower = this.structure('TOWER_01');
    if (tower.status !== 'ACTIVE') return;
    const snapshot = this.control.getSnapshot();
    const eligible = snapshot.squads.filter((squad) => squad.alive
      && squad.faction === 'BLUE'
      && this.isTowerTargetLegal(squad));
    let target = this.towerTargetSquadId
      ? eligible.find((squad) => squad.squadId === this.towerTargetSquadId)
      : undefined;
    if (!target) {
      target = eligible.sort((left, right) => this.distanceFromStructureBoundary('TOWER_01', left.position)
        - this.distanceFromStructureBoundary('TOWER_01', right.position)
        || left.squadId.localeCompare(right.squadId))[0];
      this.towerTargetSquadId = target?.squadId ?? null;
    }
    if (!target || this.towerCooldownTicks > 0) return;
    this.projectileSequence += 1;
    const projectile: MutableProjectileState = {
      attackId: `${this.matchId}:tower:${this.projectileSequence}`,
      sourceStructureId: 'TOWER_01',
      targetSquadId: target.squadId,
      launchTick: this.tick,
      hitTick: this.tick + this.config.tower.projectileFlightTicks,
      baseDamage: this.config.tower.baseDamage,
      resolvedDamage: this.config.tower.resolvedDamage,
    };
    this.pendingProjectiles.set(projectile.attackId, projectile);
    this.towerCooldownTicks = this.config.tower.attackIntervalTicks;
    this.record('TOWER_PROJECTILE_LAUNCHED', {
      launchTick: projectile.launchTick,
      hitTick: projectile.hitTick,
      baseDamage: projectile.baseDamage,
      resolvedDamage: projectile.resolvedDamage,
      fixedTarget: true,
    }, undefined, 'TOWER_01', undefined, projectile.attackId, target.squadId);
  }

  private settleDueTowerProjectiles(): void {
    const due = [...this.pendingProjectiles.values()]
      .filter((projectile) => projectile.hitTick <= this.tick)
      .sort((left, right) => left.hitTick - right.hitTick || left.attackId.localeCompare(right.attackId));
    for (const projectile of due) {
      this.pendingProjectiles.delete(projectile.attackId);
      const target = this.control.getSnapshot().squads.find((squad) => squad.squadId === projectile.targetSquadId);
      if (!target?.alive || this.phase !== 'COMBAT') {
        this.record('TOWER_PROJECTILE_CANCELLED', {
          reason: target?.alive ? 'MATCH_ENDED' : 'TARGET_DEAD',
          hitTick: projectile.hitTick,
        }, undefined, 'TOWER_01', undefined, projectile.attackId, projectile.targetSquadId);
        continue;
      }
      const damage = this.control.systemApplyOrdinaryDamage(projectile.targetSquadId, projectile.baseDamage);
      if (!damage.applied) continue;
      this.record('TOWER_PROJECTILE_HIT', {
        launchTick: projectile.launchTick,
        hitTick: projectile.hitTick,
        damage: damage.resolvedDamage,
        hpBefore: damage.hpBefore,
        hpAfter: damage.hpAfter,
      }, projectile.targetSquadId, 'TOWER_01', undefined, projectile.attackId, projectile.targetSquadId);
      this.record('SQUAD_HIT', {
        sourceKind: 'TOWER_01',
        damage: damage.resolvedDamage,
        hpBefore: damage.hpBefore,
        hpAfter: damage.hpAfter,
      }, projectile.targetSquadId, undefined, undefined, projectile.attackId);
      if (damage.killed) this.record('SQUAD_DIED', { sourceKind: 'TOWER_01' }, projectile.targetSquadId);
    }
  }

  private recordSquadDamageDiff(
    before: Readonly<VillageControlState>,
    after: Readonly<VillageControlState>,
  ): void {
    const beforeById = new Map(before.squads.map((squad) => [squad.squadId, squad] as const));
    for (const squad of after.squads) {
      const previous = beforeById.get(squad.squadId);
      if (!previous) continue;
      if (squad.hp < previous.hp) {
        this.record('SQUAD_HIT', {
          damage: previous.hp - squad.hp,
          hpBefore: previous.hp,
          hpAfter: squad.hp,
          sourceKind: 'SQUAD',
        }, squad.squadId);
      }
      if (previous.alive && !squad.alive) this.record('SQUAD_DIED', {}, squad.squadId);
    }
  }

  private isTowerTargetLegal(target: Readonly<SquadState>): boolean {
    const role = G1_ROLE_DEFINITIONS[target.role];
    if (this.distanceFromStructureBoundary('TOWER_01', target.position) > this.config.tower.range + role.radius) {
      return false;
    }
    const origin = this.structureBoundaryOrigin('TOWER_01', target.position);
    return hasGroundLineOfSight(this.lineOfSightMap, origin, target.position, 0);
  }

  private isAtAssignedStation(squad: Readonly<SquadState>, task: Readonly<MutableTaskState>): boolean {
    if (!task.station || !task.stationId || !task.targetStructureId) return false;
    const reservation = this.stationReservations.get(task.stationId);
    return reservation?.squadId === squad.squadId
      && reservation.structureId === task.targetStructureId
      && pointDistance(squad.position, task.station) <= ARRIVAL_EPSILON
      && this.isLegalStructureAttackPosition(squad.role, task.targetStructureId, squad.position);
  }

  private releaseStation(task: MutableTaskState, reason: string): void {
    const reservation = this.squadStationReservations.get(task.squadId);
    if (reservation) {
      this.stationReservations.delete(reservation.candidateId);
      this.squadStationReservations.delete(task.squadId);
      this.record('STRUCTURE_STATION_RELEASED', {
        candidateId: reservation.candidateId,
        reason,
      }, task.squadId, reservation.structureId, task.routeId);
    }
    task.stationId = null;
    task.station = null;
    task.stationFormationLayer = null;
  }

  private releaseDeadStations(snapshot: Readonly<VillageControlState>): void {
    const aliveIds = new Set(snapshot.squads.filter((squad) => squad.alive).map((squad) => squad.squadId));
    for (const task of this.tasks.values()) {
      if (!aliveIds.has(task.squadId)) this.releaseStation(task, 'SQUAD_DIED');
    }
  }

  private evaluateResult(): void {
    const reason = resolveSideAssaultResultReason({
      coreDestroyed: this.structure('CORE_01').status === 'DESTROYED',
      livingPlayerSquads: this.livingPlayerSquads().length,
      reserveSquads: this.remainingRoster().length,
      timeExpired: this.combatTicks >= this.secondsToTicks(this.config.combatSeconds),
    });
    if (reason) this.finish(reason);
  }

  private finish(reason: SideAssaultResultReason): void {
    if (this.phase === 'RESULT') return;
    for (const projectile of [...this.pendingProjectiles.values()].sort((left, right) =>
      left.attackId.localeCompare(right.attackId))) {
      this.record('TOWER_PROJECTILE_CANCELLED', {
        reason: 'MATCH_ENDED',
        hitTick: projectile.hitTick,
      }, undefined, 'TOWER_01', undefined, projectile.attackId, projectile.targetSquadId);
    }
    this.pendingProjectiles.clear();
    this.phase = 'RESULT';
    const squads = this.control.getSnapshot().squads;
    this.result = {
      reason,
      elapsedSeconds: this.ticksToSeconds(this.combatTicks),
      towerStatus: this.structure('TOWER_01').status,
      coreRemainingHp: this.structure('CORE_01').hp,
      playerSquadLosses: squads.filter((squad) => squad.faction === 'BLUE' && !squad.alive).length,
      defenderSquadLosses: squads.filter((squad) => squad.faction === 'RED' && !squad.alive).length,
    };
    this.selectedRole = null;
    this.selectedRoute = null;
    this.record('RESULT', { ...this.result });
  }

  private commandResult(
    command: SideAssaultCommandKind,
    accepted: boolean,
    reason: SideAssaultActionResult['reason'],
    acceptedSquadCount?: number,
  ): Readonly<SideAssaultActionResult> {
    this.lastCommand = command;
    this.lastCommandAccepted = accepted;
    this.lastCommandReason = reason;
    if (!accepted) this.record('COMMAND_REJECTED', { command, reason, acceptedSquadCount: acceptedSquadCount ?? 0 });
    return action(accepted, reason, undefined, acceptedSquadCount);
  }

  private resetTaskEngagement(task: MutableTaskState): void {
    task.temporaryTargetSquadId = null;
    task.pursuitOrigin = null;
    task.pursuitTicks = 0;
    task.returnAnchor = null;
    task.reacquireBlockedTargetSquadId = null;
  }

  private allowedCommands(): SideAssaultCommandKind[] {
    if (this.phase !== 'COMBAT' || this.livingPlayerSquads().length === 0) return [];
    const commands: SideAssaultCommandKind[] = ['ADVANCE'];
    if (this.structure('TOWER_01').status === 'ACTIVE') commands.push('ATTACK_TOWER');
    if (this.rallyRemaining > 0) commands.push('RALLY');
    commands.push('TURN', 'RETREAT');
    return commands;
  }

  private nextSortieSlot(routeId: SideAssaultRouteId): Point {
    const slots = this.map.binding.sortieCamps[routeId].sortieSlots;
    const used = new Set([...this.tasks.values()]
      .filter((task) => task.routeId === routeId)
      .map((task) => task.squadId));
    return clonePoint(slots[Math.min(used.size, slots.length - 1)]);
  }

  private laneOffsetForSquad(squadId: string): number {
    const index = Math.max(0, this.config.roster.findIndex((entry) => entry.squadId === squadId));
    return (index - (this.config.roster.length - 1) / 2) * 24;
  }

  private laneAdjustedPoint(squadId: string, point: Readonly<Point>, crossConnector: boolean): Point {
    const roster = this.config.roster.find((entry) => entry.squadId === squadId);
    if (!roster) return clonePoint(point);
    const offset = this.laneOffsetForSquad(squadId);
    const candidates = [offset, offset / 2, 0];
    for (const candidateOffset of candidates) {
      const candidate = crossConnector
        ? { x: point.x + candidateOffset, y: point.y }
        : { x: point.x, y: point.y + candidateOffset };
      if (isGroundPointWalkable(this.map.navigation, candidate, G1_ROLE_DEFINITIONS[roster.role].radius)) {
        return candidate;
      }
    }
    return clonePoint(point);
  }

  private defaultRallyPoint(routeId: SideAssaultRouteId): Point {
    const route = this.map.binding.routes[routeId];
    return route.stages.find((stage) => stage.kind === 'APPROACH')?.anchor
      ?? route.stages[0].anchor;
  }

  private cloneTask(task: Readonly<MutableTaskState>, control: Readonly<VillageControlState>): SideAssaultTaskState {
    const route = this.map.binding.routes[task.routeId];
    const safeStageIndex = Math.max(0, Math.min(task.stageIndex, route.stages.length - 1));
    const actual = control.squads.find((squad) => squad.squadId === task.squadId)?.position ?? { x: 0, y: 0 };
    return {
      squadId: task.squadId,
      command: task.command,
      routeId: task.routeId,
      targetRouteId: task.targetRouteId,
      stageId: route.stages[safeStageIndex].id,
      stageIndex: safeStageIndex,
      connectorId: task.currentConnectorId,
      waypointIndex: task.movementIndex,
      targetStructureId: task.targetStructureId,
      rallyPoint: task.rallyPoint ? clonePoint(task.rallyPoint) : null,
      stationId: task.stationId,
      station: task.station ? clonePoint(task.station) : null,
      stationFormationLayer: task.stationFormationLayer,
      actualPosition: clonePoint(actual),
      status: task.status,
      structureHitCount: task.structureHitCount,
      temporaryTargetSquadId: task.temporaryTargetSquadId,
      pursuitOrigin: task.pursuitOrigin ? clonePoint(task.pursuitOrigin) : null,
      pursuitTicks: task.pursuitTicks,
      returnAnchor: task.returnAnchor ? clonePoint(task.returnAnchor) : null,
      laneOffset: task.laneOffset,
    };
  }

  private statusText(snapshot: Readonly<SideAssaultSnapshot>): string {
    if (snapshot.phase === 'PREPARATION') return '选择兵种与路线，然后开始进攻。';
    if (snapshot.phase === 'RESULT') return snapshot.result?.reason === 'CORE_DESTROYED'
      ? '敌方核心已摧毁。'
      : '本局进攻结束。';
    if (snapshot.tasks.length === 0) return '选择兵种与路线，然后出营。';
    return '侧路进攻进行中。';
  }

  private objectiveText(task: Readonly<SideAssaultTaskState> | null): string {
    if (!task) return '从攻击方营地出营。';
    if (task.command === 'ADVANCE') return '进攻敌方核心；无需先摧毁炮塔。';
    if (task.command === 'ATTACK_TOWER') return '集中攻击主路防御炮塔。';
    if (task.command === 'TURN') return `转向${task.targetRouteId === 'FLANK' ? '侧路' : '主路'}。`;
    if (task.command === 'RALLY') return '前往集结点重新整队。';
    if (task.command === 'RETREAT') return '撤回攻击方营地。';
    return '原地坚守。';
  }

  private isRouteId(value: string): value is SideAssaultRouteId {
    return ROUTE_IDS.includes(value as SideAssaultRouteId);
  }

  private livingPlayerSquads(): readonly Readonly<SquadState>[] {
    return this.control.getSnapshot().squads.filter((squad) => squad.faction === 'BLUE' && squad.alive);
  }

  private remainingRoster(): SideAssaultRosterEntry[] {
    return this.config.roster
      .filter((entry) => !this.deployedPlayerSquadIds.has(entry.squadId))
      .map((entry) => ({ ...entry }));
  }

  private structure(id: SideAssaultStructureId): MutableStructureState {
    const structure = this.structures.get(id);
    if (!structure) throw new Error(`Missing side assault structure ${id}.`);
    return structure;
  }

  private issueHold(squadId: string, source: string): void {
    this.playerPort.issue(this.nextCommandId(source), { kind: 'HOLD', squadId });
  }

  private nearbyWalkable(anchor: Readonly<Point>, offset: Readonly<Point>, role: GameplayRole): Point {
    const candidate = { x: anchor.x + offset.x, y: anchor.y + offset.y };
    return isGroundPointWalkable(this.map.navigation, candidate, G1_ROLE_DEFINITIONS[role].radius)
      ? candidate
      : clonePoint(anchor);
  }

  private structureBoundaryOrigin(structureId: SideAssaultStructureId, target: Readonly<Point>): Point {
    const closest = this.closestStructureBoundaryPoint(structureId, target);
    const minimum = pointDistance(closest, target);
    if (minimum <= Number.EPSILON) return closest;
    return {
      x: closest.x + ((target.x - closest.x) / minimum) * 0.5,
      y: closest.y + ((target.y - closest.y) / minimum) * 0.5,
    };
  }

  private distanceFromStructureBoundary(structureId: SideAssaultStructureId, point: Readonly<Point>): number {
    return pointDistance(this.closestStructureBoundaryPoint(structureId, point), point);
  }

  private closestStructureBoundaryPoint(structureId: SideAssaultStructureId, target: Readonly<Point>): Point {
    const footprint = this.map.binding.structures[structureId].footprint;
    let closest = clonePoint(footprint[0]);
    let minimum = Infinity;
    for (let index = 0; index < footprint.length; index += 1) {
      const candidate = closestPointOnSegment(target, footprint[index], footprint[(index + 1) % footprint.length]);
      const distance = pointDistance(candidate, target);
      if (distance < minimum) {
        minimum = distance;
        closest = candidate;
      }
    }
    return closest;
  }

  private nextCommandId(source: string): string {
    this.commandSequence += 1;
    return `${this.matchId}:${source}:${this.commandSequence}`;
  }

  private record(
    kind: SideAssaultEvent['kind'],
    details: Readonly<Record<string, unknown>>,
    squadId?: string,
    structureId?: SideAssaultStructureId,
    routeId?: SideAssaultRouteId,
    attackId?: string,
    targetSquadId?: string,
  ): void {
    this.eventSequence += 1;
    if (this.events.length >= EVENT_LIMIT) this.events.shift();
    this.events.push(deepFreeze({
      sequence: this.eventSequence,
      matchId: this.matchId,
      tick: this.tick,
      timeSeconds: this.ticksToSeconds(this.combatTicks),
      kind,
      squadId,
      targetSquadId,
      structureId,
      routeId,
      attackId,
      details: structuredClone(details),
    }));
  }

  private secondsToTicks(seconds: number): number {
    return Math.round(seconds / SIDE_ASSAULT_FIXED_STEP_SECONDS);
  }

  private ticksToSeconds(ticks: number): number {
    return Number((ticks * SIDE_ASSAULT_FIXED_STEP_SECONDS).toFixed(2));
  }
}

export function resolveSideAssaultResultReason(input: Readonly<{
  coreDestroyed: boolean;
  livingPlayerSquads: number;
  reserveSquads: number;
  timeExpired: boolean;
}>): SideAssaultResultReason | null {
  if (input.coreDestroyed) return 'CORE_DESTROYED';
  if (input.livingPlayerSquads === 0 && input.reserveSquads === 0) return 'FORCE_EXHAUSTED';
  if (input.timeExpired) return 'TIMEOUT';
  return null;
}

function action(
  accepted: boolean,
  reason: SideAssaultActionResult['reason'],
  squadId?: string,
  acceptedSquadCount?: number,
): Readonly<SideAssaultActionResult> {
  return Object.freeze({ accepted, reason, squadId, acceptedSquadCount });
}

function createSquad(
  faction: 'BLUE' | 'RED',
  roster: Readonly<SideAssaultRosterEntry>,
  position: Readonly<Point>,
  rally: Readonly<Point>,
): SquadState {
  const role = G1_ROLE_DEFINITIONS[roster.role];
  return {
    squadId: roster.squadId,
    memberIds: Array.from({ length: role.maxMembers }, (_, index) => `${roster.squadId}-member-${index + 1}`),
    faction,
    role: roster.role,
    alive: true,
    hp: role.maxHp,
    maxHp: role.maxHp,
    position: clonePoint(position),
    order: 'IDLE',
    path: [],
    target: null,
    holdAnchor: null,
    rally: clonePoint(rally),
    cooldown: 0,
  };
}

function canSquadAttack(
  source: Readonly<SquadState>,
  target: Readonly<SquadState>,
  map: Readonly<GroundNavigationMap>,
): boolean {
  return pointDistance(source.position, target.position)
      <= G1_ROLE_DEFINITIONS[source.role].attackRange + G1_ROLE_DEFINITIONS[target.role].radius
    && hasGroundLineOfSight(map, source.position, target.position, Math.min(3, G1_ROLE_DEFINITIONS[source.role].radius / 3));
}

function squadFacing(
  squad: Readonly<SquadState>,
  observedSquads: ReadonlyMap<string, Readonly<SquadState>>,
): number {
  const destination = squad.path[0]
    ?? (squad.target ? observedSquads.get(squad.target.squadId)?.position : undefined);
  if (!destination || pointsEqual(destination, squad.position)) return squad.faction === 'BLUE' ? 0 : 180;
  const radians = Math.atan2(destination.x - squad.position.x, -(destination.y - squad.position.y));
  return (radians * 180 / Math.PI + 360) % 360;
}

function squadAnimationIntent(squad: Readonly<SquadState>): SideAssaultAnimationIntent {
  if (!squad.alive || squad.order === 'DEAD') return 'DEATH';
  if (squad.order === 'MOVING' || squad.order === 'RETREATING') return 'MOVE';
  if (squad.order === 'ATTACKING') return 'ATTACK';
  if (squad.order === 'HOLDING') return 'HOLD';
  return 'IDLE';
}

function phaseTimer(
  snapshot: Readonly<SideAssaultSnapshot>,
  config: Readonly<SideAssaultConfig>,
): SideAssaultPresentationSnapshot['phaseTimer'] {
  if (snapshot.phase === 'PREPARATION') {
    return {
      phase: snapshot.phase,
      elapsedSeconds: snapshot.preparationElapsedSeconds,
      remainingSeconds: snapshot.preparationRemainingSeconds,
      totalSeconds: config.preparationSeconds,
    };
  }
  return {
    phase: snapshot.phase,
    elapsedSeconds: snapshot.combatElapsedSeconds,
    remainingSeconds: snapshot.phase === 'RESULT' ? 0 : snapshot.combatRemainingSeconds,
    totalSeconds: config.combatSeconds,
  };
}

function closestPointOnSegment(point: Readonly<Point>, start: Readonly<Point>, end: Readonly<Point>): Point {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (dx === 0 && dy === 0) return clonePoint(start);
  const ratio = Math.max(0, Math.min(1,
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy)));
  return { x: start.x + ratio * dx, y: start.y + ratio * dy };
}

function pointDistance(left: Readonly<Point>, right: Readonly<Point>): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function pointLength(point: Readonly<Point>): number {
  return Math.hypot(point.x, point.y);
}

function normalizedPoint(point: Readonly<Point>): Point | null {
  const length = pointLength(point);
  if (length <= Number.EPSILON) return null;
  return { x: point.x / length, y: point.y / length };
}

function pointsEqual(left: Readonly<Point>, right: Readonly<Point>): boolean {
  return Math.abs(left.x - right.x) < 1e-6 && Math.abs(left.y - right.y) < 1e-6;
}

function isFinitePoint(point: Readonly<Point>): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

function clonePoint(point: Readonly<Point>): Point {
  return { x: point.x, y: point.y };
}

function cloneSquad(squad: Readonly<SquadState>): SquadState {
  return {
    ...squad,
    memberIds: [...squad.memberIds],
    position: clonePoint(squad.position),
    path: squad.path.map(clonePoint),
    target: squad.target ? { ...squad.target } : null,
    holdAnchor: squad.holdAnchor ? clonePoint(squad.holdAnchor) : null,
    rally: clonePoint(squad.rally),
  };
}

function cloneStructure(structure: Readonly<MutableStructureState>): SideAssaultStructureState {
  return { ...structure, position: clonePoint(structure.position) };
}

function cloneProjectile(projectile: Readonly<MutableProjectileState>): SideAssaultProjectileState {
  return { ...projectile };
}

function cloneEvent(event: Readonly<SideAssaultEvent>): SideAssaultEvent {
  return { ...event, details: event.details ? structuredClone(event.details) : undefined };
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
