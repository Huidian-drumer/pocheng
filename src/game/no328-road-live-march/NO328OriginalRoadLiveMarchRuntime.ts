import { ControlSimulation, type ActorBoundCommandPort } from '../g1/ControlSimulation';
import {
  findGroundPath,
  hasGroundLineOfSight,
  isGroundPointWalkable,
  type GroundNavigationMap,
} from '../g1/groundNavigation';
import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import { resolveOrdinaryDamage } from '../g1/OrdinaryDamage';
import type { ControlSimulationFixture } from '../g1/VillageControlFixture';
import type { GameplayRole, Point, SquadState } from '../g1/types';
import { NO328_RUSH_RIVER_MAP } from '../g2/FrontierVillageMap';
import { NO328_BREAKTHROUGH_B0 } from '../breakthrough/BreakthroughB0Config';
import contractJson from '../../../config/maps/NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json';
import {
  createGroundNavigationHooks,
  checkRoadCorridorRoute,
  loadRoadCorridorContract,
  type RoadCorridorContractV1,
  type RoadCorridorRoute,
} from '../no328-road-corridor/RoadCorridorContract';
import {
  buildMovementWaypointPlan,
  createRoadCorridorDerivedNavigationMap,
  type RoadCorridorMovementWaypoint,
} from '../no328-road-corridor/RoadCorridorEvidence';
import {
  ROAD_LIVE_MARCH_RULES_BUILD_HASH,
  ROAD_LIVE_MARCH_RULES_BUILD_ID,
} from './NO328OriginalRoadLiveMarchBuildIdentity';
import { ROAD_LIVE_MARCH_COMBAT_BINDING } from './NO328OriginalRoadLiveMarchCombatConfig';
import {
  ROAD_LIVE_MARCH_FIXED_STEP_SECONDS,
  ROAD_LIVE_MARCH_MODE_ID,
  type RoadLiveMarchActionResult,
  type RoadLiveMarchContractRouteId,
  type RoadLiveMarchEvent,
  type RoadLiveMarchEventKind,
  type RoadLiveMarchPhase,
  type RoadLiveMarchPresentationSnapshot,
  type RoadLiveMarchPresentationUnit,
  type RoadLiveMarchResult,
  type RoadLiveMarchRosterEntry,
  type RoadLiveMarchStructureId,
  type RoadLiveMarchTaskState,
  type RoadLiveMarchUiRouteId,
} from './types';

const PLAYER_ACTOR_ID = 'road-live-march-local-player';
const DEFENDER_ACTOR_ID = 'road-live-march-ai-defender';
const ARRIVAL_EPSILON = 0.8;
const OCCUPANCY_PADDING = 4;
const EVENT_LIMIT = 8_192;
const PREPARATION_SECONDS = NO328_BREAKTHROUGH_B0.preparationSeconds;
const COMBAT_SECONDS = NO328_BREAKTHROUGH_B0.combatSeconds;
const LOCAL_ENGAGEMENT_BUFFER = NO328_BREAKTHROUGH_B0.pursuit.maxDistanceFromOrigin;
const TOWER_CENTER = ROAD_LIVE_MARCH_COMBAT_BINDING.structureCenters.TOWER_01;
const CORE_CENTER = ROAD_LIVE_MARCH_COMBAT_BINDING.structureCenters.CORE_01;
const ROUTE_MAPPING: Readonly<Record<RoadLiveMarchUiRouteId, RoadLiveMarchContractRouteId>> = Object.freeze({
  MAIN: 'BLUE',
  FLANK: 'YELLOW',
});
const UI_ROUTES = Object.freeze([
  { id: 'MAIN' as const, label: '主路', contractRouteId: 'BLUE' as const },
  { id: 'FLANK' as const, label: '侧路', contractRouteId: 'YELLOW' as const },
]);
const INITIAL_ROSTER: readonly RoadLiveMarchRosterEntry[] = Object.freeze([
  { rosterId: 'blue-infantry-1', role: 'infantry' },
  { rosterId: 'blue-infantry-2', role: 'infantry' },
  { rosterId: 'blue-spearman-1', role: 'spearman' },
  { rosterId: 'blue-archer-1', role: 'archer' },
  { rosterId: 'blue-archer-2', role: 'archer' },
  { rosterId: 'blue-shield-1', role: 'shield' },
]);

interface PlannedWaypoint extends RoadCorridorMovementWaypoint {
  readonly segmentKind: string;
  readonly bridgeGroupId: string | null;
}

interface TerminalReservation {
  readonly slotId: string;
  readonly squadId: string;
  readonly role: GameplayRole;
  readonly point: Point;
  readonly reachedContractGoal: boolean;
}

interface MutableTask {
  readonly squadId: string;
  readonly spawnSequence: number;
  readonly routeId: RoadLiveMarchUiRouteId;
  readonly contractRouteId: RoadLiveMarchContractRouteId;
  readonly waypoints: readonly PlannedWaypoint[];
  readonly fullWaypointCount: number;
  readonly terminal: TerminalReservation;
  waypointIndex: number;
  status: RoadLiveMarchTaskState['status'];
  waitReason: string | null;
  heldBridgeGroupId: string | null;
  commandSequence: number;
  temporaryTargetSquadId: string | null;
  returnAnchor: Point | null;
  attackStationId: string | null;
  attackStation: Point | null;
  structureCooldownTicks: number;
  structureHitCount: number;
}

interface MutableStructure {
  readonly structureId: RoadLiveMarchStructureId;
  readonly maxHp: number;
  readonly position: Point;
  hp: number;
  status: 'ACTIVE' | 'DESTROYED';
}

const CORE_STATIONS = ROAD_LIVE_MARCH_COMBAT_BINDING.coreStations;

export interface RoadLiveMarchRuntimeOptions {
  readonly contract?: unknown;
}

/**
 * Movement-only composition for the restored NO328 scene. ControlSimulation is
 * the sole position authority; this layer only sequences frozen route points.
 */
export class NO328OriginalRoadLiveMarchRuntime {
  private readonly contract: RoadCorridorContractV1;
  private readonly navigation: GroundNavigationMap;
  private readonly routePlans: Readonly<Record<RoadLiveMarchContractRouteId, readonly PlannedWaypoint[]>>;
  private control!: ControlSimulation;
  private playerPort!: ActorBoundCommandPort;
  private defenderPort!: ActorBoundCommandPort;
  private readonly tasks = new Map<string, MutableTask>();
  private readonly bridgeLocks = new Map<string, string>();
  private readonly structureStationReservations = new Map<string, string>();
  private readonly structures = new Map<RoadLiveMarchStructureId, MutableStructure>();
  private readonly headwayHeldThisTick = new Set<string>();
  private readonly events: RoadLiveMarchEvent[] = [];
  private reserveRoster: RoadLiveMarchRosterEntry[] = [];
  private phase: RoadLiveMarchPhase = 'PREPARATION';
  private selectedRole: GameplayRole | null = null;
  private selectedRoute: RoadLiveMarchUiRouteId | null = null;
  private preparationTicks = 0;
  private combatTicks = 0;
  private matchSequence = 0;
  private snapshotSequence = 0;
  private eventSequence = 0;
  private spawnSequence = 0;
  private matchId = '';
  private rallyRemaining = NO328_BREAKTHROUGH_B0.rallyUses;
  private result: RoadLiveMarchResult | null = null;
  private towerCooldownTicks = 0;
  private lastSquadHp = new Map<string, number>();

  public constructor(options: Readonly<RoadLiveMarchRuntimeOptions> = {}) {
    this.contract = loadRoadCorridorContract(options.contract ?? contractJson);
    this.validateFrozenContract();
    this.navigation = createRoadCorridorDerivedNavigationMap(
      NO328_RUSH_RIVER_MAP.groundNavigation,
      this.contract,
    );
    this.routePlans = Object.freeze({
      BLUE: this.buildPlan('BLUE'),
      YELLOW: this.buildPlan('YELLOW'),
    });
    this.validateDerivedRoutes();
    this.createMatch();
  }

  public restart(): Readonly<RoadLiveMarchPresentationSnapshot> {
    this.createMatch();
    return this.getPresentationSnapshot();
  }

  public startEarly(): boolean {
    if (this.phase !== 'PREPARATION') return false;
    this.phase = 'COMBAT';
    this.record('PHASE_CHANGED', { phase: this.phase });
    return true;
  }

  public selectRole(role: GameplayRole): Readonly<RoadLiveMarchActionResult> {
    if (!this.isRole(role)) return action(false, 'ROLE_EXHAUSTED');
    if (!this.reserveRoster.some((entry) => entry.role === role)) {
      this.selectedRole = null;
      return action(false, 'ROLE_EXHAUSTED');
    }
    this.selectedRole = this.selectedRole === role ? null : role;
    if (this.selectedRole) this.record('ROLE_SELECTED', { role: this.selectedRole });
    return action(true, 'OK');
  }

  public selectRoute(routeId: RoadLiveMarchUiRouteId): Readonly<RoadLiveMarchActionResult> {
    if (!this.isUiRoute(routeId)) return action(false, 'INVALID_ROUTE');
    this.selectedRoute = this.selectedRoute === routeId ? null : routeId;
    if (this.selectedRoute) {
      this.record('ROUTE_SELECTED', {
        routeId: this.selectedRoute,
        contractRouteId: ROUTE_MAPPING[this.selectedRoute],
      }, undefined, this.selectedRoute);
    }
    return action(true, 'OK');
  }

  public sortie(routeOverride?: RoadLiveMarchUiRouteId): Readonly<RoadLiveMarchActionResult> {
    const routeId = routeOverride ?? this.selectedRoute;
    if (!routeId) return action(false, 'NO_ROUTE_SELECTED');
    if (!this.isUiRoute(routeId)) return action(false, 'INVALID_ROUTE');
    if (!this.selectedRole) return action(false, 'NO_ROLE_SELECTED');
    const rosterIndex = this.reserveRoster.findIndex((entry) => entry.role === this.selectedRole);
    if (rosterIndex < 0) return action(false, 'ROLE_EXHAUSTED');
    const roster = this.reserveRoster[rosterIndex];
    const spawn = this.requireEndpoint('ATTACKER_EXIT').point;
    if (!this.exitIsAvailable(roster.role, spawn)) {
      this.record('SORTIE_REJECTED', { reason: 'EXIT_OCCUPIED', role: roster.role, routeId }, undefined, routeId);
      return action(false, 'EXIT_OCCUPIED');
    }
    const squad = createSquad(roster, spawn);
    const contractRouteId = ROUTE_MAPPING[routeId];
    if (!this.control.systemSpawnSquad(squad)) {
      return action(false, 'NO_SQUAD_ACCEPTED');
    }
    this.reserveRoster.splice(rosterIndex, 1);
    if (this.phase === 'PREPARATION') this.startEarly();
    const fullPlan = this.routePlans[contractRouteId];
    const coreApproach = this.requireEndpoint('CORE_APPROACH').point;
    const terminal: TerminalReservation = Object.freeze({
      slotId: `${squad.squadId}:CORE_APPROACH`,
      squadId: squad.squadId,
      role: roster.role,
      point: clonePoint(coreApproach),
      reachedContractGoal: true,
    });
    const waypoints = fullPlan;
    const task: MutableTask = {
      squadId: squad.squadId,
      spawnSequence: ++this.spawnSequence,
      routeId,
      contractRouteId,
      waypoints,
      fullWaypointCount: fullPlan.length,
      terminal,
      waypointIndex: 0,
      status: 'ROUTING',
      waitReason: null,
      heldBridgeGroupId: null,
      commandSequence: 0,
      temporaryTargetSquadId: null,
      returnAnchor: null,
      attackStationId: null,
      attackStation: null,
      structureCooldownTicks: 0,
      structureHitCount: 0,
    };
    this.tasks.set(squad.squadId, task);
    this.advanceReachedWaypoints(task, squad.position);
    this.issueNextWaypoint(task);
    this.record('SORTIE', {
      role: squad.role,
      routeId,
      contractRouteId,
      spawn: clonePoint(spawn),
      terminalSlotId: terminal.slotId,
      terminal: clonePoint(terminal.point),
    }, squad.squadId, routeId);
    if (!this.reserveRoster.some((entry) => entry.role === this.selectedRole)) this.selectedRole = null;
    return action(true, 'OK', squad.squadId, 1);
  }

  /** One-use whole-army order: break local pursuits and resume each squad's assigned road objective. */
  public rally(): Readonly<RoadLiveMarchActionResult> {
    if (this.phase !== 'COMBAT') return action(false, 'NOT_ACTIVE');
    if (this.rallyRemaining <= 0) return action(false, 'RALLY_EXHAUSTED');
    const snapshot = this.control.getSnapshot();
    const active = [...this.tasks.values()].filter((task) =>
      snapshot.squads.some((squad) => squad.squadId === task.squadId && squad.alive));
    if (active.length === 0) return action(false, 'NO_ACTIVE_SQUADS');
    this.rallyRemaining -= 1;
    for (const task of active) {
      task.temporaryTargetSquadId = null;
      task.returnAnchor = null;
      task.waitReason = null;
      const squad = snapshot.squads.find((entry) => entry.squadId === task.squadId);
      if (!squad?.alive) continue;
      if (task.waypointIndex < task.waypoints.length) {
        task.status = 'ROUTING';
        this.issueNextWaypoint(task);
      } else {
        this.ensureStructureStation(task, squad, 'RALLY_USED');
      }
    }
    this.record('RALLY_USED', { affectedSquadCount: active.length, rallyRemaining: this.rallyRemaining });
    return action(true, 'OK', undefined, active.length);
  }

  public step(): void {
    if (this.phase === 'RESULT') return;
    if (this.phase === 'PREPARATION') this.preparationTicks += 1;
    else this.combatTicks += 1;
    this.headwayHeldThisTick.clear();
    this.enforceHeadway();
    this.control.step(ROAD_LIVE_MARCH_FIXED_STEP_SECONDS);
    this.handleCommandResults();
    this.recordSquadDamageAndDeaths();
    this.updateTasks();
    this.updateTower();
    this.updateStructureAttacks();
    this.evaluateResult();
  }

  public getEvents(afterSequence = 0): Readonly<{
    afterSequence: number;
    latestSequence: number;
    events: readonly Readonly<RoadLiveMarchEvent>[];
  }> {
    return Object.freeze({
      afterSequence,
      latestSequence: this.eventSequence,
      events: this.events.filter((entry) => entry.sequence > afterSequence).map((entry) => structuredClone(entry)),
    });
  }

  public getPresentationSnapshot(): Readonly<RoadLiveMarchPresentationSnapshot> {
    const state = this.control.getSnapshot();
    const tasks = [...this.tasks.values()]
      .sort((left, right) => left.spawnSequence - right.spawnSequence)
      .map((task) => this.publicTask(task, state.squads.find((squad) => squad.squadId === task.squadId)));
    const blueUnits = state.squads.filter((squad) => squad.faction === 'BLUE')
      .flatMap((squad) => this.presentationUnits(squad));
    const redUnits = state.squads.filter((squad) => squad.faction === 'RED')
      .flatMap((squad) => this.presentationUnits(squad));
    const preparationElapsedSeconds = this.preparationTicks * ROAD_LIVE_MARCH_FIXED_STEP_SECONDS;
    const combatElapsedSeconds = this.combatTicks * ROAD_LIVE_MARCH_FIXED_STEP_SECONDS;
    const preparationRemainingSeconds = Math.max(0, PREPARATION_SECONDS - preparationElapsedSeconds);
    const phaseElapsed = this.phase === 'PREPARATION' ? preparationElapsedSeconds : combatElapsedSeconds;
    const combatRemainingSeconds = Math.max(0, COMBAT_SECONDS - combatElapsedSeconds);
    const phaseRemaining = this.phase === 'PREPARATION'
      ? preparationRemainingSeconds
      : this.phase === 'COMBAT' ? combatRemainingSeconds : 0;
    const selectedTask = tasks.at(-1) ?? null;
    return deepFreeze({
      protocolVersion: 1,
      modeId: ROAD_LIVE_MARCH_MODE_ID,
      configId: 'NO328_ORIGINAL_ROAD_LIVE_MARCH_CONFIG_V1',
      configVersion: '1.1.0',
      rulesBuildId: ROAD_LIVE_MARCH_RULES_BUILD_ID,
      rulesBuildHash: ROAD_LIVE_MARCH_RULES_BUILD_HASH,
      matchId: this.matchId,
      snapshotSequence: ++this.snapshotSequence,
      mapId: 'MAP01_FRONTIER_VILLAGE',
      layoutId: ROAD_LIVE_MARCH_MODE_ID,
      mapLayoutVersion: 'NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1@1.1.0',
      contentHash: this.contract.contractHash,
      mapHash: this.contract.contractHash,
      contractId: 'NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1',
      contractVersion: '1.1.0',
      contractHash: this.contract.contractHash,
      tick: state.tick,
      fixedStepSeconds: ROAD_LIVE_MARCH_FIXED_STEP_SECONDS,
      phase: this.phase,
      preparationElapsedSeconds,
      preparationRemainingSeconds,
      combatElapsedSeconds,
      combatRemainingSeconds,
      phaseTimer: { phase: this.phase, elapsedSeconds: phaseElapsed, remainingSeconds: phaseRemaining, totalSeconds: this.phase === 'PREPARATION' ? PREPARATION_SECONDS : COMBAT_SECONDS },
      combatTimer: { elapsedSeconds: combatElapsedSeconds, remainingSeconds: combatRemainingSeconds },
      playerFaction: 'BLUE',
      defenderFaction: 'RED',
      aiFaction: 'RED',
      squads: state.squads,
      units: blueUnits,
      visibleEnemyUnits: redUnits,
      structures: [...this.structures.values()].map((structure) => ({
        structureId: structure.structureId,
        hp: structure.hp,
        maxHp: structure.maxHp,
        status: structure.status,
        position: clonePoint(structure.position),
      })),
      tasks,
      reserveRoster: this.reserveRoster.map(cloneRoster),
      remainingDeploymentRoster: this.reserveRoster.map(cloneRoster),
      activeDeploymentZones: [],
      selectedRole: this.selectedRole,
      selectedRoleId: this.selectedRole,
      selectedRoute: this.selectedRoute,
      routeId: this.selectedRoute,
      currentRoute: selectedTask?.routeId ?? null,
      routes: UI_ROUTES,
      result: this.result ? structuredClone(this.result) : null,
      winnerId: this.result?.winnerId ?? null,
      commandState: {
        lastCommand: '',
        lastAccepted: true,
        lastReason: 'OK',
        rallyRemaining: this.rallyRemaining,
        allowedCommands: this.phase === 'COMBAT' && this.rallyRemaining > 0 ? ['RALLY'] : [],
      },
      clockSec: combatElapsedSeconds,
      roleId: this.selectedRole,
      playerUnitId: state.squads.filter((squad) => squad.faction === 'BLUE').at(-1)?.squadId ?? null,
      isDeployed: state.squads.some((squad) => squad.faction === 'BLUE'),
      statusText: this.statusText(tasks),
      objectiveText: '从基地出战，沿原道路突破守军并摧毁敌方核心',
      coordinateContract: this.contract.coordinateMapping,
      derivedNavigation: {
        sourceObstacleCount: NO328_RUSH_RIVER_MAP.groundNavigation.obstacles.length,
        appendedFootprintCount: 2,
        obstacleCount: this.navigation.obstacles.length,
        appendedFootprintIds: this.contract.structureFootprints.map((entry) => `road-contract-structure:${entry.id}`),
      },
      bridgeLocks: [...this.bridgeLocks.entries()].map(([bridgeGroupId, squadId]) => ({ bridgeGroupId, squadId })),
      events: this.events.slice(-128).map((entry) => structuredClone(entry)),
    });
  }

  private createMatch(): void {
    const fixture: ControlSimulationFixture = {
      id: 'NO328_ORIGINAL_ROAD_LIVE_MARCH_FIXTURE',
      label: 'NO328 ORIGINAL ROAD LIVE COMBAT',
      fixedStepSeconds: ROAD_LIVE_MARCH_FIXED_STEP_SECONDS,
      map: this.navigation,
      actors: [
        { actorId: PLAYER_ACTOR_ID, faction: 'BLUE' },
        { actorId: DEFENDER_ACTOR_ID, faction: 'RED' },
      ],
      commandPointConfig: {
        BLUE: { initial: 0, max: 0 },
        RED: { initial: 0, max: 0 },
      },
      initialSquads: createDefenders(),
    };
    this.control = new ControlSimulation(fixture, {
      combatDamageMultiplier: NO328_BREAKTHROUGH_B0.ordinaryDamageMultiplier,
    });
    this.playerPort = this.control.createCommandPort(PLAYER_ACTOR_ID);
    this.defenderPort = this.control.createCommandPort(DEFENDER_ACTOR_ID);
    this.tasks.clear();
    this.bridgeLocks.clear();
    this.structureStationReservations.clear();
    this.structures.clear();
    this.structures.set('TOWER_01', {
      structureId: 'TOWER_01',
      hp: NO328_BREAKTHROUGH_B0.tower.maxHp,
      maxHp: NO328_BREAKTHROUGH_B0.tower.maxHp,
      status: 'ACTIVE',
      position: clonePoint(TOWER_CENTER),
    });
    this.structures.set('CORE_01', {
      structureId: 'CORE_01',
      hp: NO328_BREAKTHROUGH_B0.core.maxHp,
      maxHp: NO328_BREAKTHROUGH_B0.core.maxHp,
      status: 'ACTIVE',
      position: clonePoint(CORE_CENTER),
    });
    this.headwayHeldThisTick.clear();
    this.events.length = 0;
    this.reserveRoster = INITIAL_ROSTER.map(cloneRoster);
    this.phase = 'PREPARATION';
    this.selectedRole = null;
    this.selectedRoute = null;
    this.preparationTicks = 0;
    this.combatTicks = 0;
    this.snapshotSequence = 0;
    this.eventSequence = 0;
    this.spawnSequence = 0;
    this.matchId = `road-live-march-${++this.matchSequence}`;
    this.rallyRemaining = NO328_BREAKTHROUGH_B0.rallyUses;
    this.result = null;
    this.towerCooldownTicks = 0;
    this.lastSquadHp = new Map(this.control.getSnapshot().squads.map((squad) => [squad.squadId, squad.hp]));
    for (const squad of this.control.getSnapshot().squads.filter((entry) => entry.faction === 'RED')) {
      this.defenderPort.issue(`road-live:defender:hold:${squad.squadId}`, { kind: 'HOLD', squadId: squad.squadId });
    }
  }

  private validateFrozenContract(): void {
    if (this.contract.contractId !== 'NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1'
      || this.contract.contractVersion !== '1.1.0'
      || this.contract.contractHash !== 'sha256:5c3c597db5afd79e0c557dd77f11f305f1f7d44bc4322a390b7fae6f232cd967') {
      throw new Error('Frozen NO328 road-corridor identity mismatch.');
    }
    if (this.contract.canonicalMapHash !== NO328_RUSH_RIVER_MAP.contentHash) {
      throw new Error('Road-corridor canonical map hash does not match the runtime MapDefinition.');
    }
    if (this.contract.structureFootprints.length !== 2) {
      throw new Error('Road live march requires exactly the two surveyed Barracks footprints.');
    }
  }

  private validateDerivedRoutes(): void {
    for (const routeId of Object.values(ROUTE_MAPPING)) {
      const summary = checkRoadCorridorRoute(this.contract, routeId, {
        sampleSpacing: this.contract.navigationPolicy.sampleSpacing,
        requiredNodeTolerance: this.contract.navigationPolicy.requiredNodeTolerance,
        navigationHooks: createGroundNavigationHooks(this.navigation, this.contract.navigationPolicy.groundClearance),
      });
      if (!summary.pass) throw new Error(`Frozen route ${routeId} failed derived-navigation validation.`);
    }
  }

  private buildPlan(routeId: RoadLiveMarchContractRouteId): readonly PlannedWaypoint[] {
    const route = this.requireRoute(routeId);
    const segmentById = new Map(this.contract.segments.map((segment) => [segment.id, segment] as const));
    const bridgeGroupBySegment = buildBridgeGroups(route, segmentById);
    return Object.freeze(buildMovementWaypointPlan(this.contract, route).map((waypoint) => {
      const segment = segmentById.get(waypoint.segmentId);
      if (!segment) throw new Error(`Missing frozen segment ${waypoint.segmentId}.`);
      return Object.freeze({
        ...waypoint,
        point: clonePoint(waypoint.point),
        segmentKind: segment.kind,
        bridgeGroupId: bridgeGroupBySegment.get(segment.id) ?? null,
      });
    }));
  }

  private enforceHeadway(): void {
    const snapshot = this.control.getSnapshot();
    const squadById = new Map(snapshot.squads.map((squad) => [squad.squadId, squad] as const));
    const ordered = [...this.tasks.values()].sort((left, right) => left.spawnSequence - right.spawnSequence);
    for (const task of ordered) {
      if (!isRoadRoutingStatus(task.status) || task.status === 'BLOCKED') continue;
      const squad = squadById.get(task.squadId);
      if (!squad?.alive || squad.order !== 'MOVING') continue;
      const unsafeLeaderId = this.headwayBlocker(task, squadById);
      if (!unsafeLeaderId) continue;
      this.issueHold(task, 'WAITING_FOR_HEADWAY', `SQUAD:${unsafeLeaderId}`);
      this.headwayHeldThisTick.add(task.squadId);
    }
  }

  private updateTasks(): void {
    const snapshot = this.control.getSnapshot();
    for (const task of [...this.tasks.values()].sort((left, right) => left.spawnSequence - right.spawnSequence)) {
      const squad = snapshot.squads.find((entry) => entry.squadId === task.squadId);
      if (!squad?.alive) {
        if (task.status !== 'DEAD') {
          task.status = 'DEAD';
          this.releaseBridge(task);
          this.releaseStructureStation(task);
        }
        continue;
      }
      if (task.status === 'BLOCKED' || task.status === 'DEAD') continue;

      if (task.temporaryTargetSquadId) {
        const target = snapshot.squads.find((entry) => entry.squadId === task.temporaryTargetSquadId);
        if (!target?.alive || squad.order === 'IDLE' || squad.order === 'HOLDING') {
          this.beginReturnToRoute(task, squad, target?.alive ? 'TARGET_UNREACHABLE' : 'TARGET_DEFEATED');
        }
        continue;
      }

      if (task.status === 'RETURNING_TO_ROUTE') {
        if (!task.returnAnchor || distance(squad.position, task.returnAnchor) <= ARRIVAL_EPSILON) {
          task.returnAnchor = null;
          task.status = 'ROUTING';
          this.record('ROUTE_RESUMED', { waypointIndex: task.waypointIndex }, task.squadId, task.routeId);
          this.issueNextWaypoint(task);
        } else if (squad.order !== 'MOVING') {
          this.issueMove(task, task.returnAnchor, 'return-to-road');
        }
        continue;
      }

      if (isRoadRoutingStatus(task.status)) {
        this.advanceReachedWaypoints(task, squad.position);
        if (task.waypointIndex >= task.waypoints.length) {
          this.ensureStructureStation(task, squad, 'ROUTE_COMPLETE');
          continue;
        }
        if (this.tryBeginLocalEngagement(task, squad, snapshot.squads)) continue;
        if (this.headwayHeldThisTick.has(task.squadId)) continue;
        if (squad.order !== 'MOVING') this.issueNextWaypoint(task);
        continue;
      }

      if (task.status === 'WAITING_FOR_STRUCTURE_SLOT') {
        this.ensureStructureStation(task, squad, 'STATION_RETRY');
        continue;
      }
      if (task.status === 'MOVING_TO_STRUCTURE') {
        if (task.attackStation && distance(squad.position, task.attackStation) <= ARRIVAL_EPSILON) {
          task.status = 'ATTACKING_STRUCTURE';
          task.waitReason = null;
          this.issueHold(task, 'ATTACKING_STRUCTURE', null);
        } else if (task.attackStation && squad.order !== 'MOVING') {
          this.issueMove(task, task.attackStation, 'structure-station');
        }
      }
    }
  }

  private advanceReachedWaypoints(task: MutableTask, position: Readonly<Point>): void {
    while (task.waypointIndex < task.waypoints.length
      && distance(position, task.waypoints[task.waypointIndex].point) <= ARRIVAL_EPSILON) {
      const reached = task.waypoints[task.waypointIndex];
      task.waypointIndex += 1;
      this.record('WAYPOINT_REACHED', {
        sequence: reached.sequence,
        segmentId: reached.segmentId,
        segmentKind: reached.segmentKind,
      }, task.squadId, task.routeId);
      const next = task.waypoints[task.waypointIndex];
      if (task.heldBridgeGroupId && next?.bridgeGroupId !== task.heldBridgeGroupId) {
        this.releaseBridge(task);
      }
    }
    if (task.waypointIndex < task.waypoints.length) return;
    this.releaseBridge(task);
    task.waitReason = null;
    this.record('CONTRACT_GOAL_REACHED', {
      terminalSlotId: task.terminal.slotId,
      position: clonePoint(task.terminal.point),
    }, task.squadId, task.routeId);
  }

  private issueNextWaypoint(task: MutableTask): void {
    if (task.waypointIndex >= task.waypoints.length) return;
    const target = task.waypoints[task.waypointIndex];
    const blocker = this.headwayBlocker(task);
    if (blocker) {
      this.issueHold(task, 'WAITING_FOR_HEADWAY', `SQUAD:${blocker}`);
      return;
    }
    if (target.bridgeGroupId && task.heldBridgeGroupId !== target.bridgeGroupId) {
      const holder = this.bridgeLocks.get(target.bridgeGroupId);
      if (holder && holder !== task.squadId) {
        if (task.status !== 'WAITING_FOR_BRIDGE') {
          this.record('BRIDGE_WAIT_STARTED', {
            bridgeGroupId: target.bridgeGroupId,
            holderSquadId: holder,
          }, task.squadId, task.routeId);
        }
        this.issueHold(task, 'WAITING_FOR_BRIDGE', `BRIDGE:${target.bridgeGroupId}`);
        return;
      }
      this.bridgeLocks.set(target.bridgeGroupId, task.squadId);
      task.heldBridgeGroupId = target.bridgeGroupId;
      this.record('BRIDGE_LOCK_ACQUIRED', { bridgeGroupId: target.bridgeGroupId }, task.squadId, task.routeId);
    }
    task.status = 'ROUTING';
    task.waitReason = null;
    const commandId = `road-live:${task.squadId}:move:${task.commandSequence++}:${task.waypointIndex}`;
    this.playerPort.issue(commandId, { kind: 'MOVE', squadId: task.squadId, target: clonePoint(target.point) });
  }

  private issueMove(task: MutableTask, target: Readonly<Point>, source: string): void {
    const commandId = `road-live:${task.squadId}:move:${task.commandSequence++}:${source}`;
    this.playerPort.issue(commandId, { kind: 'MOVE', squadId: task.squadId, target: clonePoint(target) });
  }

  private issueHold(
    task: MutableTask,
    status: RoadLiveMarchTaskState['status'],
    reason: string | null,
  ): void {
    task.status = status;
    task.waitReason = reason;
    const commandId = `road-live:${task.squadId}:hold:${task.commandSequence++}`;
    this.playerPort.issue(commandId, { kind: 'HOLD', squadId: task.squadId });
  }

  private tryBeginLocalEngagement(
    task: MutableTask,
    squad: Readonly<SquadState>,
    squads: readonly Readonly<SquadState>[],
  ): boolean {
    const waypoint = task.waypoints[task.waypointIndex] ?? task.waypoints.at(-1);
    if (waypoint?.segmentKind === 'BRIDGE') return false;
    const definition = G1_ROLE_DEFINITIONS[squad.role];
    const target = squads
      .filter((candidate) => candidate.alive && candidate.faction === 'RED')
      .filter((candidate) => distance(squad.position, candidate.position)
        <= definition.attackRange + LOCAL_ENGAGEMENT_BUFFER + G1_ROLE_DEFINITIONS[candidate.role].radius)
      .filter((candidate) => hasGroundLineOfSight(
        this.navigation,
        squad.position,
        candidate.position,
        Math.min(definition.radius, G1_ROLE_DEFINITIONS[candidate.role].radius),
      ))
      .sort((left, right) => distance(squad.position, left.position) - distance(squad.position, right.position)
        || left.squadId.localeCompare(right.squadId))[0];
    if (!target) return false;
    task.temporaryTargetSquadId = target.squadId;
    task.returnAnchor = clonePoint(squad.position);
    task.status = 'ENGAGING';
    task.waitReason = null;
    this.releaseBridge(task);
    const commandId = `road-live:${task.squadId}:attack:${task.commandSequence++}:${target.squadId}`;
    this.playerPort.issue(commandId, { kind: 'ATTACK', squadId: task.squadId, targetSquadId: target.squadId });
    this.record('ATTACK_STARTED', {
      targetSquadId: target.squadId,
      returnAnchor: clonePoint(task.returnAnchor),
    }, task.squadId, task.routeId);
    return true;
  }

  private beginReturnToRoute(task: MutableTask, squad: Readonly<SquadState>, reason: string): void {
    task.temporaryTargetSquadId = null;
    task.status = 'RETURNING_TO_ROUTE';
    task.waitReason = reason;
    const anchor = task.returnAnchor ? clonePoint(task.returnAnchor) : clonePoint(squad.position);
    task.returnAnchor = anchor;
    this.issueMove(task, anchor, 'return-to-road');
  }

  private ensureStructureStation(
    task: MutableTask,
    squad: Readonly<SquadState>,
    trigger: string,
  ): void {
    if (this.structure('CORE_01').status === 'DESTROYED') return;
    if (task.attackStation && task.attackStationId) {
      task.status = 'MOVING_TO_STRUCTURE';
      if (squad.order !== 'MOVING') this.issueMove(task, task.attackStation, 'structure-station');
      return;
    }
    const candidates = CORE_STATIONS
      .filter((candidate) => (candidate.roles as readonly GameplayRole[]).includes(squad.role))
      .filter((candidate) => !this.structureStationReservations.has(candidate.id))
      .filter((candidate) => isGroundPointWalkable(this.navigation, candidate.point, G1_ROLE_DEFINITIONS[squad.role].radius))
      .filter((candidate) => findGroundPath(
        this.navigation,
        squad.position,
        candidate.point,
        G1_ROLE_DEFINITIONS[squad.role].radius,
      ).length > 0)
      .filter((candidate) => this.canStrikeCoreFrom(squad.role, candidate.point))
      .sort((left, right) => distance(squad.position, left.point) - distance(squad.position, right.point)
        || left.id.localeCompare(right.id));
    const selected = candidates[0];
    if (!selected) {
      task.status = 'WAITING_FOR_STRUCTURE_SLOT';
      task.waitReason = 'NO_UNOCCUPIED_LEGAL_CORE_STATION';
      this.issueHold(task, 'WAITING_FOR_STRUCTURE_SLOT', task.waitReason);
      this.record('STRUCTURE_STATION_WAITING', { structureId: 'CORE_01', trigger }, task.squadId, task.routeId);
      return;
    }
    task.attackStationId = selected.id;
    task.attackStation = clonePoint(selected.point);
    task.status = 'MOVING_TO_STRUCTURE';
    task.waitReason = null;
    this.structureStationReservations.set(selected.id, task.squadId);
    this.record('STRUCTURE_STATION_ASSIGNED', {
      structureId: 'CORE_01',
      stationId: selected.id,
      station: clonePoint(selected.point),
      trigger,
    }, task.squadId, task.routeId);
    this.issueMove(task, selected.point, 'structure-station');
  }

  private canStrikeCoreFrom(role: GameplayRole, station: Readonly<Point>): boolean {
    const definition = G1_ROLE_DEFINITIONS[role];
    const boundary = ROAD_LIVE_MARCH_COMBAT_BINDING.coreBoundary;
    const boundaryPoint = { x: Math.min(boundary.maxX, Math.max(boundary.minX, station.x)), y: boundary.approachY };
    return distance(station, boundaryPoint) <= definition.attackRange + 0.01
      && hasGroundLineOfSight(this.navigation, station, boundaryPoint, Math.min(3, definition.radius));
  }

  private releaseStructureStation(task: MutableTask): void {
    if (task.attackStationId && this.structureStationReservations.get(task.attackStationId) === task.squadId) {
      this.structureStationReservations.delete(task.attackStationId);
    }
    task.attackStationId = null;
    task.attackStation = null;
  }

  private updateStructureAttacks(): void {
    const core = this.structure('CORE_01');
    if (core.status === 'DESTROYED') return;
    const snapshot = this.control.getSnapshot();
    for (const task of [...this.tasks.values()].sort((left, right) => left.spawnSequence - right.spawnSequence)) {
      if (task.status !== 'ATTACKING_STRUCTURE' || !task.attackStation) continue;
      const squad = snapshot.squads.find((entry) => entry.squadId === task.squadId);
      if (!squad?.alive || !this.canStrikeCoreFrom(squad.role, squad.position)) continue;
      task.structureCooldownTicks = Math.max(0, task.structureCooldownTicks - 1);
      if (task.structureCooldownTicks > 0) continue;
      const definition = G1_ROLE_DEFINITIONS[squad.role];
      const damage = resolveOrdinaryDamage(definition.baseDamage, NO328_BREAKTHROUGH_B0.ordinaryDamageMultiplier);
      const hpBefore = core.hp;
      core.hp = Math.max(0, core.hp - damage.resolvedDamage);
      task.structureHitCount += 1;
      task.structureCooldownTicks = Math.max(1,
        Math.round(definition.attackInterval / ROAD_LIVE_MARCH_FIXED_STEP_SECONDS));
      this.record('STRUCTURE_HIT', {
        structureId: core.structureId,
        damage: damage.resolvedDamage,
        hpBefore,
        hpAfter: core.hp,
      }, task.squadId, task.routeId);
      if (core.hp <= 0) {
        core.status = 'DESTROYED';
        this.record('STRUCTURE_DESTROYED', { structureId: core.structureId }, task.squadId, task.routeId);
        break;
      }
    }
  }

  private updateTower(): void {
    const tower = this.structure('TOWER_01');
    if (tower.status === 'DESTROYED' || this.phase !== 'COMBAT') return;
    this.towerCooldownTicks = Math.max(0, this.towerCooldownTicks - 1);
    if (this.towerCooldownTicks > 0) return;
    const target = this.control.getSnapshot().squads
      .filter((squad) => squad.alive && squad.faction === 'BLUE')
      .filter((squad) => distance(tower.position, squad.position)
        <= NO328_BREAKTHROUGH_B0.tower.range + G1_ROLE_DEFINITIONS[squad.role].radius)
      .sort((left, right) => distance(tower.position, left.position) - distance(tower.position, right.position)
        || left.squadId.localeCompare(right.squadId))[0];
    if (!target) return;
    const attackId = `road-live:tower:${this.control.getSnapshot().tick}:${target.squadId}`;
    this.record('TOWER_PROJECTILE_LAUNCHED', {
      attackId,
      sourceStructureId: tower.structureId,
      targetSquadId: target.squadId,
    }, undefined);
    const applied = this.control.systemApplyOrdinaryDamage(target.squadId, NO328_BREAKTHROUGH_B0.tower.baseDamage);
    if (applied.applied) {
      this.record('TOWER_PROJECTILE_HIT', {
        attackId,
        sourceStructureId: tower.structureId,
        targetSquadId: target.squadId,
        damage: applied.resolvedDamage,
        hpBefore: applied.hpBefore,
        hpAfter: applied.hpAfter,
      }, target.squadId);
    }
    this.towerCooldownTicks = NO328_BREAKTHROUGH_B0.tower.attackIntervalTicks;
  }

  private recordSquadDamageAndDeaths(): void {
    const snapshot = this.control.getSnapshot();
    for (const squad of snapshot.squads) {
      const previous = this.lastSquadHp.get(squad.squadId) ?? squad.maxHp;
      if (squad.hp < previous) {
        this.record('SQUAD_HIT', {
          targetSquadId: squad.squadId,
          damage: previous - squad.hp,
          hpBefore: previous,
          hpAfter: squad.hp,
        }, squad.squadId);
      }
      if (previous > 0 && !squad.alive) this.record('SQUAD_DIED', { targetSquadId: squad.squadId }, squad.squadId);
      this.lastSquadHp.set(squad.squadId, squad.hp);
    }
  }

  private evaluateResult(): void {
    if (this.result) return;
    const snapshot = this.control.getSnapshot();
    let reason: RoadLiveMarchResult['reason'] | null = null;
    let winner: 'BLUE' | 'RED' | null = null;
    if (this.structure('CORE_01').status === 'DESTROYED') {
      reason = 'CORE_DESTROYED';
      winner = 'BLUE';
    } else if (this.combatTicks * ROAD_LIVE_MARCH_FIXED_STEP_SECONDS >= COMBAT_SECONDS) {
      reason = 'TIMEOUT';
      winner = 'RED';
    } else if (this.reserveRoster.length === 0
      && !snapshot.squads.some((squad) => squad.alive && squad.faction === 'BLUE')) {
      reason = 'FORCE_EXHAUSTED';
      winner = 'RED';
    }
    if (!reason || !winner) return;
    this.phase = 'RESULT';
    this.result = Object.freeze({
      winnerId: winner,
      winner,
      reason,
      elapsedSeconds: this.combatTicks * ROAD_LIVE_MARCH_FIXED_STEP_SECONDS,
      towerStatus: this.structure('TOWER_01').status,
      coreRemainingHp: this.structure('CORE_01').hp,
      playerSquadLosses: snapshot.squads.filter((squad) => squad.faction === 'BLUE' && !squad.alive).length,
      defenderSquadLosses: snapshot.squads.filter((squad) => squad.faction === 'RED' && !squad.alive).length,
    });
    this.record('RESULT', {
      winnerId: this.result.winnerId,
      reason: this.result.reason,
      elapsedSeconds: this.result.elapsedSeconds,
      towerStatus: this.result.towerStatus,
      coreRemainingHp: this.result.coreRemainingHp,
    });
  }

  private structure(id: RoadLiveMarchStructureId): MutableStructure {
    const value = this.structures.get(id);
    if (!value) throw new Error(`Missing road-live structure ${id}.`);
    return value;
  }

  private handleCommandResults(): void {
    for (const result of this.control.drainCommandResults()) {
      if (result.accepted || !result.commandId.includes(':move:')) continue;
      const task = [...this.tasks.values()].find((entry) => result.commandId.startsWith(`road-live:${entry.squadId}:move:`));
      if (!task) continue;
      task.status = 'BLOCKED';
      task.waitReason = result.reasonCode;
      this.releaseBridge(task);
      this.record('COMMAND_REJECTED', {
        commandId: result.commandId,
        reasonCode: result.reasonCode,
        debugMessage: result.debugMessage,
      }, task.squadId, task.routeId);
    }
  }

  private releaseBridge(task: MutableTask): void {
    if (!task.heldBridgeGroupId) return;
    const bridgeGroupId = task.heldBridgeGroupId;
    if (this.bridgeLocks.get(bridgeGroupId) === task.squadId) this.bridgeLocks.delete(bridgeGroupId);
    task.heldBridgeGroupId = null;
    this.record('BRIDGE_LOCK_RELEASED', { bridgeGroupId }, task.squadId, task.routeId);
  }

  private exitIsAvailable(role: GameplayRole, spawn: Readonly<Point>): boolean {
    const radius = G1_ROLE_DEFINITIONS[role].radius;
    return this.control.getSnapshot().squads.every((squad) => !squad.alive
      || distance(spawn, squad.position) >= radius + G1_ROLE_DEFINITIONS[squad.role].radius + OCCUPANCY_PADDING);
  }

  private headwayBlocker(
    task: MutableTask,
    suppliedSquadById?: ReadonlyMap<string, Readonly<SquadState>>,
  ): string | null {
    const snapshot = suppliedSquadById ? null : this.control.getSnapshot();
    const squadById = suppliedSquadById
      ?? new Map(snapshot?.squads.map((squad) => [squad.squadId, squad] as const));
    const squad = squadById.get(task.squadId);
    if (!squad?.alive) return null;
    const target = task.waypoints[task.waypointIndex]?.point;
    if (!target) return null;
    const candidates = [...this.tasks.values()]
      .filter((candidate) => candidate.squadId !== task.squadId)
      .sort((left, right) => left.spawnSequence - right.spawnSequence);
    for (const candidate of candidates) {
      const leader = squadById.get(candidate.squadId);
      if (!leader?.alive || !isRoadRoutingStatus(candidate.status)) continue;
      const required = G1_ROLE_DEFINITIONS[squad.role].radius
        + G1_ROLE_DEFINITIONS[leader.role].radius + OCCUPANCY_PADDING;
      if (distance(squad.position, leader.position) >= required) continue;
      const squadDistanceToTarget = distance(squad.position, target);
      const otherDistanceToTarget = distance(leader.position, target);
      if (otherDistanceToTarget < squadDistanceToTarget - 0.01
        || (Math.abs(otherDistanceToTarget - squadDistanceToTarget) <= 0.01
          && candidate.spawnSequence < task.spawnSequence)) return leader.squadId;
    }
    return null;
  }

  private presentationUnits(squad: Readonly<SquadState>): RoadLiveMarchPresentationUnit[] {
    const task = this.tasks.get(squad.squadId);
    const facing = facingDegrees(squad);
    return squad.memberIds.map((unitId, formationIndex) => {
      const waypoint = task?.waypoints[task.waypointIndex] ?? task?.waypoints.at(-1);
      return {
        unitId,
        squadId: squad.squadId,
        formationIndex,
        faction: squad.faction,
        role: squad.role,
        // The group center is authoritative. Tuanjie alone expands members into
        // its bridge-safe visual formation; applying offsets here would double it.
        position2D: clonePoint(squad.position),
        alive: squad.alive,
        hp: squad.hp,
        maxHp: squad.maxHp,
        order: squad.order,
        visible: true,
        routeId: task?.routeId ?? null,
        task: task
          ? task.status === 'ATTACKING_STRUCTURE' || task.status === 'MOVING_TO_STRUCTURE'
            ? 'STRUCTURE_ATTACK'
            : task.status === 'ENGAGING' || task.status === 'RETURNING_TO_ROUTE'
              ? 'COMBAT'
              : 'MARCH'
          : squad.faction === 'RED' ? 'DEFEND' : null,
        currentSegmentId: waypoint?.segmentId ?? null,
        currentSegmentKind: waypoint?.segmentKind ?? null,
        facing,
        animationIntent: squad.order === 'DEAD'
          ? 'DEATH'
          : squad.order === 'ATTACKING'
            ? 'ATTACK'
            : squad.order === 'MOVING' || squad.order === 'RETREATING'
              ? 'MOVE'
              : squad.order === 'HOLDING' ? 'HOLD' : 'IDLE',
      };
    });
  }

  private publicTask(task: MutableTask, squad: Readonly<SquadState> | undefined): RoadLiveMarchTaskState {
    const waypoint = task.waypoints[task.waypointIndex] ?? task.waypoints.at(-1);
    return {
      squadId: task.squadId,
      routeId: task.routeId,
      contractRouteId: task.contractRouteId,
      task: task.status === 'ATTACKING_STRUCTURE' || task.status === 'MOVING_TO_STRUCTURE'
        || task.status === 'WAITING_FOR_STRUCTURE_SLOT'
        ? 'STRUCTURE_ATTACK'
        : task.status === 'ENGAGING' || task.status === 'RETURNING_TO_ROUTE'
          ? 'COMBAT'
          : 'MARCH',
      status: task.status,
      waypointIndex: task.waypointIndex,
      waypointCount: task.waypoints.length,
      fullWaypointCount: task.fullWaypointCount,
      currentSegmentId: waypoint?.segmentId ?? null,
      currentSegmentKind: waypoint?.segmentKind ?? null,
      bridgeGroupId: task.heldBridgeGroupId,
      arrivalSlotId: task.terminal.slotId,
      terminalSlotId: task.terminal.slotId,
      terminalPosition: clonePoint(task.terminal.point),
      reachedGoal: task.waypointIndex >= task.waypoints.length,
      reachedContractGoal: task.waypointIndex >= task.waypoints.length,
      waitReason: squad?.alive === false ? 'SQUAD_DEAD' : task.waitReason,
      temporaryTargetSquadId: task.temporaryTargetSquadId,
      attackStationId: task.attackStationId,
      attackStation: task.attackStation ? clonePoint(task.attackStation) : null,
      structureHitCount: task.structureHitCount,
    };
  }

  private statusText(tasks: readonly RoadLiveMarchTaskState[]): string {
    if (this.result) return this.result.winnerId === 'BLUE' ? '敌方核心已摧毁，本场进攻成功' : '本场进攻结束';
    if (tasks.length === 0) return '请选择兵种和路线，然后点击出战';
    if (tasks.some((task) => task.status === 'ENGAGING')) return '部队正在接敌，战斗结束后将返回原路线';
    if (tasks.some((task) => task.status === 'RETURNING_TO_ROUTE')) return '局部战斗结束，部队正在恢复原路线';
    if (tasks.some((task) => task.status === 'ATTACKING_STRUCTURE')) return '部队正在攻击敌方核心';
    if (tasks.some((task) => task.status === 'MOVING_TO_STRUCTURE')) return '部队已突破防线，正在接近核心';
    if (tasks.some((task) => task.status === 'WAITING_FOR_BRIDGE')) return '前方桥面通行中，后队正在安全等待';
    if (tasks.some((task) => task.status === 'WAITING_FOR_HEADWAY')) return '前队占位，后队正在保持安全间距';
    if (tasks.some((task) => task.status === 'WAITING_FOR_STRUCTURE_SLOT')) return '核心前方站位暂满，后队正在安全等待';
    return '部队正沿原道路行军';
  }

  private requireRoute(routeId: RoadLiveMarchContractRouteId): RoadCorridorRoute {
    const route = this.contract.routes.find((entry) => entry.id === routeId);
    if (!route || route.status !== 'VALID') throw new Error(`Frozen route ${routeId} is unavailable.`);
    return route;
  }

  private requireEndpoint(endpointId: string) {
    const endpoint = this.contract.endpoints.find((entry) => entry.id === endpointId);
    if (!endpoint) throw new Error(`Frozen endpoint ${endpointId} is unavailable.`);
    return endpoint;
  }

  private isUiRoute(value: string): value is RoadLiveMarchUiRouteId {
    return value === 'MAIN' || value === 'FLANK';
  }

  private isRole(value: string): value is GameplayRole {
    return value === 'infantry' || value === 'spearman' || value === 'archer' || value === 'shield';
  }

  private record(
    kind: RoadLiveMarchEventKind,
    details: Readonly<Record<string, unknown>>,
    squadId?: string,
    routeId?: RoadLiveMarchUiRouteId,
  ): void {
    this.events.push(Object.freeze({
      sequence: ++this.eventSequence,
      matchId: this.matchId,
      tick: this.control.getSnapshot().tick,
      timeSeconds: this.control.getSnapshot().tick * ROAD_LIVE_MARCH_FIXED_STEP_SECONDS,
      kind,
      squadId,
      routeId,
      details: structuredClone(details),
    }));
    if (this.events.length > EVENT_LIMIT) this.events.splice(0, this.events.length - EVENT_LIMIT);
  }
}

function buildBridgeGroups(
  route: RoadCorridorRoute,
  segmentById: ReadonlyMap<string, RoadCorridorContractV1['segments'][number]>,
): ReadonlyMap<string, string> {
  const groups = new Map<string, string>();
  let groupStart = -1;
  for (let index = 0; index <= route.orderedSegmentIds.length; index += 1) {
    const segmentId = route.orderedSegmentIds[index];
    const isBridge = segmentId ? segmentById.get(segmentId)?.kind === 'BRIDGE' : false;
    if (isBridge && groupStart < 0) groupStart = index;
    if (isBridge || groupStart < 0) continue;
    const bridgeIds = route.orderedSegmentIds.slice(groupStart, index);
    const groupId = `${route.id}:BRIDGE:${bridgeIds[0]}..${bridgeIds.at(-1)}`;
    bridgeIds.forEach((id) => groups.set(id, groupId));
    groupStart = -1;
  }
  return groups;
}

function createSquad(roster: RoadLiveMarchRosterEntry, position: Readonly<Point>): SquadState {
  return createFactionSquad(roster.rosterId, 'BLUE', roster.role, position);
}

function createDefenders(): readonly SquadState[] {
  return ROAD_LIVE_MARCH_COMBAT_BINDING.defenders.map((binding) =>
    createFactionSquad(binding.squadId, 'RED', binding.role, binding.position));
}

function createFactionSquad(
  squadId: string,
  faction: 'BLUE' | 'RED',
  role: GameplayRole,
  position: Readonly<Point>,
): SquadState {
  const definition = G1_ROLE_DEFINITIONS[role];
  return {
    squadId,
    memberIds: Array.from({ length: definition.maxMembers }, (_, index) => `${squadId}-member-${index + 1}`),
    faction,
    role,
    alive: true,
    hp: definition.maxHp,
    maxHp: definition.maxHp,
    position: clonePoint(position),
    order: 'IDLE',
    path: [],
    target: null,
    holdAnchor: null,
    rally: clonePoint(position),
    cooldown: 0,
  };
}

function facingDegrees(squad: Readonly<SquadState>): number {
  const target = squad.path[0];
  if (!target) return 0;
  // Gameplay +Y projects to world -Z.  Keep this identical to the proven
  // SideAssault projection so the rendered formation follows, rather than
  // crosses, narrow bridge decks.
  const radians = Math.atan2(target.x - squad.position.x, -(target.y - squad.position.y));
  return (radians * 180 / Math.PI + 360) % 360;
}

function isRoadRoutingStatus(status: RoadLiveMarchTaskState['status']): boolean {
  return status === 'ROUTING' || status === 'WAITING_FOR_HEADWAY' || status === 'WAITING_FOR_BRIDGE';
}

function action(
  accepted: boolean,
  reason: RoadLiveMarchActionResult['reason'],
  squadId?: string,
  acceptedSquadCount?: number,
): RoadLiveMarchActionResult {
  return Object.freeze({ accepted, reason, squadId, acceptedSquadCount });
}

function cloneRoster(entry: RoadLiveMarchRosterEntry): RoadLiveMarchRosterEntry {
  return { ...entry };
}

function clonePoint(point: Readonly<Point>): Point {
  return { x: point.x, y: point.y };
}

function distance(left: Readonly<Point>, right: Readonly<Point>): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function deepFreeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach((entry) => deepFreeze(entry));
  }
  return value;
}
