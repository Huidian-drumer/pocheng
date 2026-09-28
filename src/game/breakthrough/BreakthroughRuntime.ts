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
import { NO328_BREAKTHROUGH_B0 } from './BreakthroughB0Config';
import {
  BREAKTHROUGH_RULES_BUILD_HASH,
  BREAKTHROUGH_RULES_BUILD_ID,
} from './BreakthroughBuildIdentity';
import { NO328_BREAKTHROUGH_MAP } from './BreakthroughMap';
import {
  BREAKTHROUGH_FIXED_STEP_SECONDS,
  BREAKTHROUGH_MODE_ID,
  type BreakthroughB0Config,
  type BreakthroughAnimationIntent,
  type BreakthroughDeploymentZoneId,
  type BreakthroughDefenderAssignmentKind,
  type BreakthroughDefenderTaskState,
  type BreakthroughEngagementState,
  type BreakthroughEvent,
  type BreakthroughMapBindingDefinition,
  type BreakthroughPresentationSnapshot,
  type BreakthroughPresentationUnit,
  type BreakthroughProjectileState,
  type BreakthroughResult,
  type BreakthroughResultReason,
  type BreakthroughRosterEntry,
  type BreakthroughRuntimeMap,
  type BreakthroughSnapshot,
  type BreakthroughSquadTaskState,
  type BreakthroughStationFormationLayer,
  type BreakthroughStationRejectionCounts,
  type BreakthroughStrategicTask,
  type BreakthroughStructureId,
  type BreakthroughStructureState,
} from './types';

const PLAYER_ACTOR_ID = 'breakthrough-local-player';
const DEFENDER_ACTOR_ID = 'breakthrough-defense-ai';
const EVENT_LIMIT = 16_384;
const STATION_ARRIVAL_EPSILON = 2;
const OCCUPANCY_PADDING = 4;
const DEFENDER_LOCAL_RESPONSE_RADIUS = 230;
const STRUCTURE_STATION_LATERAL_SPACING = 30;
const STRUCTURE_STATION_LATERAL_STEPS = Object.freeze([0, 1, -1]);
const STRUCTURE_WAIT_LATERAL_SPACING = 52;
const STRUCTURE_WAIT_LATERAL_STEPS = Object.freeze([2, -2, 3, -3, 0, 1, -1]);
const STRUCTURE_WAIT_OUTWARD_PADDING = 44;

export const BREAKTHROUGH_PLAYER_ROSTER: readonly BreakthroughRosterEntry[] = Object.freeze([
  { squadId: 'blue-infantry-1', role: 'infantry' },
  { squadId: 'blue-infantry-2', role: 'infantry' },
  { squadId: 'blue-spearman-1', role: 'spearman' },
  { squadId: 'blue-archer-1', role: 'archer' },
  { squadId: 'blue-archer-2', role: 'archer' },
  { squadId: 'blue-shield-1', role: 'shield' },
]);

interface MutableStructureState {
  structureId: BreakthroughStructureId;
  hp: number;
  maxHp: number;
  status: 'ACTIVE' | 'DESTROYED';
  position: Point;
}

interface MutableTaskState {
  squadId: string;
  strategicTarget: BreakthroughStrategicTask;
  temporaryTargetSquadId: string | null;
  pursuitOrigin: Point | null;
  pursuitTicks: number;
  engagementState: BreakthroughEngagementState;
  reacquireBlockedTargetSquadId: string | null;
  returnAnchor: Point | null;
  failureReason: 'UNREACHABLE_ATTACK_STATION' | 'ATTACK_STATION_OCCUPIED' | null;
  stationId: string | null;
  station: Point | null;
  stationRetryRevision: number;
  stationRetryTick: number;
  stationFormationLayer: BreakthroughStationFormationLayer | null;
  stationCandidateCount: number;
  stationRejections: BreakthroughStationRejectionCounts;
  waitingSinceTick: number | null;
  accumulatedWaitingTicks: number;
  waitingPosition: Point | null;
  lastProgressTick: number;
  lastReassignmentTrigger: string | null;
  structureHitCount: number;
}

interface StructureStationGeometry {
  readonly candidateId: string;
  readonly structureId: BreakthroughStructureId;
  readonly position: Point;
  readonly band: 'MELEE' | 'RANGED';
  readonly formationLayer: BreakthroughStationFormationLayer;
  readonly preference: number;
}

interface StructureStationCandidate extends StructureStationGeometry {
  readonly pathDistance: number;
}

interface StructureStationReservation {
  readonly candidateId: string;
  readonly structureId: BreakthroughStructureId;
  readonly squadId: string;
  readonly role: GameplayRole;
  readonly position: Point;
  readonly band: 'MELEE' | 'RANGED';
  readonly formationLayer: BreakthroughStationFormationLayer;
}

type StationSpaceRejection = 'RESERVED' | 'FRIENDLY_OCCUPIED' | null;

type StationAssignmentResult = 'ASSIGNED' | 'WAITING' | 'UNREACHABLE';
type StationPathCache = Map<string, readonly Point[]>;

interface MutableProjectileState {
  attackId: string;
  sourceStructureId: 'TOWER_01';
  targetSquadId: string;
  launchTick: number;
  hitTick: number;
  baseDamage: number;
  resolvedDamage: number;
}

interface DefenderPlan {
  readonly squadId: string;
  readonly home: Point;
  readonly reserve: boolean;
  assignment: BreakthroughDefenderAssignmentKind;
  assignmentAnchor: Point;
  assignmentStartedTick: number;
  temporaryTargetSquadId: string | null;
  pursuitOrigin: Point | null;
  pursuitTicks: number;
  engagementState: BreakthroughEngagementState;
  reacquireBlockedTargetSquadId: string | null;
  returnAnchor: Point | null;
}

interface StructureStrikeIntent {
  readonly squadId: string;
  readonly structureId: BreakthroughStructureId;
  readonly baseDamage: number;
}

export interface BreakthroughDeployResult {
  readonly accepted: boolean;
  readonly reason:
    | 'OK'
    | 'NOT_COMBAT'
    | 'NO_ROLE_SELECTED'
    | 'ROLE_EXHAUSTED'
    | 'INVALID_ZONE'
    | 'OUTSIDE_DEPLOYMENT_ZONE'
    | 'INVALID_POSITION'
    | 'POSITION_BLOCKED'
    | 'DUPLICATE_COMMAND'
    | 'UNREACHABLE_ATTACK_STATION';
  readonly commandId: string;
  readonly squadId: string | null;
}

export interface BreakthroughActionResult {
  readonly accepted: boolean;
  readonly reason:
    | 'OK'
    | 'NOT_ACTIVE'
    | 'ROLE_EXHAUSTED'
    | 'NO_DEPLOYED_SQUADS'
    | 'RALLY_ALREADY_USED'
    | 'RALLY_NOT_SELECTED'
    | 'TARGET_DESTROYED'
    | 'NO_SQUAD_ACCEPTED';
  readonly acceptedSquadCount?: number;
}

export interface BreakthroughRuntimeOptions {
  readonly map?: Readonly<BreakthroughRuntimeMap>;
  readonly config?: Readonly<BreakthroughB0Config>;
}

/**
 * Independent B0 attack-half composition. ControlSimulation remains the sole
 * squad movement/combat authority; this layer owns only breakthrough rules,
 * structures, delayed tower attacks and persistent strategic tasks.
 */
export class BreakthroughRuntime {
  private readonly map: Readonly<BreakthroughRuntimeMap>;
  private readonly config: Readonly<BreakthroughB0Config>;
  private readonly lineOfSightMap: Readonly<GroundNavigationMap>;
  private control!: ControlSimulation;
  private playerPort!: ActorBoundCommandPort;
  private defenderPort!: ActorBoundCommandPort;
  private readonly structures = new Map<BreakthroughStructureId, MutableStructureState>();
  private readonly tasks = new Map<string, MutableTaskState>();
  private readonly defenderPlans = new Map<string, DefenderPlan>();
  private readonly deployedPlayerSquadIds = new Set<string>();
  private readonly consumedDeployCommandIds = new Set<string>();
  private readonly structureCooldownTicks = new Map<string, number>();
  private readonly stationReservations = new Map<string, StructureStationReservation>();
  private readonly squadStationReservations = new Map<string, StructureStationReservation>();
  private readonly stationGeometryCache = new Map<string, readonly StructureStationGeometry[]>();
  private readonly pendingProjectiles = new Map<string, MutableProjectileState>();
  private readonly events: BreakthroughEvent[] = [];
  private phase: 'PREPARATION' | 'COMBAT' | 'RESULT' = 'PREPARATION';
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
  private rallySelectionActive = false;
  private rallyRemaining: 0 | 1 = 1;
  private towerCooldownTicks = 0;
  private towerTargetSquadId: string | null = null;
  private result: BreakthroughResult | null = null;
  private coreHitThisTick = false;
  private towerHitThisTick = false;
  private stationReservationRevision = 0;

  public constructor(options: Readonly<BreakthroughRuntimeOptions> = {}) {
    this.map = options.map ?? NO328_BREAKTHROUGH_MAP;
    this.config = options.config ?? NO328_BREAKTHROUGH_B0;
    if (this.config.fixedStepSeconds !== BREAKTHROUGH_FIXED_STEP_SECONDS) {
      throw new RangeError('Breakthrough runtime requires a fixed 50ms B0 config.');
    }
    const excludedSelfObstacleIds = new Set([
      'tower-cannon-l3-center-north',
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

  public restart(): Readonly<BreakthroughPresentationSnapshot> {
    this.createMatch();
    return this.getPresentationSnapshot();
  }

  public startEarly(): boolean {
    if (this.phase !== 'PREPARATION') return false;
    this.startCombat();
    return true;
  }

  public selectDeploymentRole(role: GameplayRole): Readonly<BreakthroughActionResult> {
    if (this.phase === 'RESULT') return action(false, 'NOT_ACTIVE');
    if (this.remainingRoster().every((entry) => entry.role !== role)) {
      this.selectedRole = null;
      this.rallySelectionActive = false;
      return action(false, 'ROLE_EXHAUSTED');
    }
    if (this.selectedRole === role && !this.rallySelectionActive) {
      this.selectedRole = null;
    } else {
      this.selectedRole = role;
      this.rallySelectionActive = false;
      this.record('PLAYER_DEPLOYMENT_SELECTED', { role });
    }
    return action(true, 'OK');
  }

  public cancelInteraction(): Readonly<BreakthroughActionResult> {
    this.selectedRole = null;
    this.rallySelectionActive = false;
    return action(true, 'OK');
  }

  public deploySelectedAt(
    zoneId: BreakthroughDeploymentZoneId,
    position: Readonly<Point>,
    explicitCommandId?: string,
  ): Readonly<BreakthroughDeployResult> {
    const commandId = explicitCommandId ?? this.nextCommandId('deploy');
    if (this.consumedDeployCommandIds.has(commandId)) {
      return this.deployResult(false, 'DUPLICATE_COMMAND', commandId, null);
    }
    this.consumedDeployCommandIds.add(commandId);
    if (this.phase !== 'COMBAT') return this.deployResult(false, 'NOT_COMBAT', commandId, null);
    const zone = this.map.binding.deploymentZones[zoneId];
    if (!zone) return this.deployResult(false, 'INVALID_ZONE', commandId, null);
    if (!this.selectedRole) return this.deployResult(false, 'NO_ROLE_SELECTED', commandId, null);
    const rosterEntry = this.remainingRoster().find((entry) => entry.role === this.selectedRole);
    if (!rosterEntry) return this.deployResult(false, 'ROLE_EXHAUSTED', commandId, null);
    const role = G1_ROLE_DEFINITIONS[rosterEntry.role];
    if (pointDistance(position, zone.center) > zone.radius - role.radius) {
      return this.deployResult(false, 'OUTSIDE_DEPLOYMENT_ZONE', commandId, null);
    }
    if (!isGroundPointWalkable(this.map.navigation, position, role.radius)) {
      return this.deployResult(false, 'INVALID_POSITION', commandId, null);
    }
    const snapshot = this.control.getSnapshot();
    const blocked = snapshot.squads.some((squad) => squad.alive
      && pointDistance(position, squad.position)
        < role.radius + G1_ROLE_DEFINITIONS[squad.role].radius + OCCUPANCY_PADDING);
    if (blocked) return this.deployResult(false, 'POSITION_BLOCKED', commandId, null);

    const squad = createSquad('BLUE', rosterEntry, position, zone.center);
    if (!this.control.systemSpawnSquad(squad)) {
      return this.deployResult(false, 'INVALID_POSITION', commandId, null);
    }
    const target: BreakthroughStrategicTask = this.structure('TOWER_01').status === 'ACTIVE'
      ? 'TOWER_01'
      : 'CORE_01';
    const task: MutableTaskState = {
      squadId: squad.squadId,
      strategicTarget: target,
      temporaryTargetSquadId: null,
      pursuitOrigin: null,
      pursuitTicks: 0,
      engagementState: 'ADVANCING',
      reacquireBlockedTargetSquadId: null,
      returnAnchor: null,
      failureReason: null,
      stationId: null,
      station: null,
      stationRetryRevision: 0,
      stationRetryTick: 0,
      stationFormationLayer: null,
      stationCandidateCount: 0,
      stationRejections: emptyStationRejections(),
      waitingSinceTick: null,
      accumulatedWaitingTicks: 0,
      waitingPosition: null,
      lastProgressTick: this.tick,
      lastReassignmentTrigger: 'PLAYER_DEPLOYED',
      structureHitCount: 0,
    };
    this.tasks.set(squad.squadId, task);
    this.deployedPlayerSquadIds.add(squad.squadId);
    const assignment = this.resumeStrategicTask(task, this.control.getSnapshot());
    if (assignment === 'UNREACHABLE') {
      this.tasks.delete(squad.squadId);
      // A legal spawn remains deployed and safely held; the explicit failure is
      // surfaced instead of teleporting or retrying the same invalid order.
      this.issueHold(this.playerPort, squad.squadId, 'deploy-unreachable');
      this.record('COMMAND_REJECTED', {
        squadId: squad.squadId,
        reason: 'UNREACHABLE_ATTACK_STATION',
      });
      return this.deployResult(true, 'UNREACHABLE_ATTACK_STATION', commandId, squad.squadId);
    }
    this.record('PLAYER_DEPLOYED', {
      squadId: squad.squadId,
      role: squad.role,
      zoneId,
      position: clonePoint(position),
      strategicTarget: target,
    }, squad.squadId);
    if (!this.remainingRoster().some((entry) => entry.role === this.selectedRole)) this.selectedRole = null;
    return this.deployResult(true, 'OK', commandId, squad.squadId);
  }

  public beginRallySelection(): Readonly<BreakthroughActionResult> {
    if (this.phase !== 'COMBAT') return action(false, 'NOT_ACTIVE');
    if (this.rallyRemaining === 0) return action(false, 'RALLY_ALREADY_USED');
    if (this.livingPlayerSquads().length === 0) return action(false, 'NO_DEPLOYED_SQUADS');
    this.selectedRole = null;
    this.rallySelectionActive = true;
    return action(true, 'OK');
  }

  public chooseRallyTarget(structureId: BreakthroughStructureId): Readonly<BreakthroughActionResult> {
    if (this.phase !== 'COMBAT') return action(false, 'NOT_ACTIVE');
    if (!this.rallySelectionActive) return action(false, 'RALLY_NOT_SELECTED');
    if (this.rallyRemaining === 0) return action(false, 'RALLY_ALREADY_USED');
    if (this.structure(structureId).status === 'DESTROYED') return action(false, 'TARGET_DESTROYED');
    const snapshot = this.control.getSnapshot();
    const stationPathCache: StationPathCache = new Map();
    const candidates = snapshot.squads
      .filter((candidate) => candidate.alive
        && candidate.faction === 'BLUE'
        && this.deployedPlayerSquadIds.has(candidate.squadId))
      .map((squad) => ({ squad, task: this.tasks.get(squad.squadId) }))
      .filter((entry): entry is { squad: Readonly<SquadState>; task: MutableTaskState } => Boolean(entry.task))
      .filter((entry) => this.hasReachableStation(entry.squad, structureId, stationPathCache))
      .sort((left, right) => left.squad.squadId.localeCompare(right.squad.squadId));
    if (candidates.length === 0) return action(false, 'NO_SQUAD_ACCEPTED', 0);
    for (const { task } of candidates) {
      this.releaseStationReservation(task, 'TARGET_CHANGED');
      this.finishStationWaiting(task);
      task.strategicTarget = structureId;
      task.temporaryTargetSquadId = null;
      task.pursuitOrigin = null;
      task.pursuitTicks = 0;
      task.engagementState = 'ADVANCING';
      task.reacquireBlockedTargetSquadId = null;
      task.returnAnchor = null;
      task.failureReason = null;
      task.waitingPosition = null;
      task.lastReassignmentTrigger = 'RALLY_TARGET_CHANGED';
    }
    const accepted = this.resumeStrategicTasksBatch(
      candidates,
      snapshot,
      structureId,
      'rally',
      stationPathCache,
    );
    if (accepted === 0) throw new Error('Reachable rally preflight produced no accepted squad.');
    this.rallyRemaining = 0;
    this.rallySelectionActive = false;
    this.record('RALLY_USED', { structureId, acceptedSquadCount: accepted }, undefined, structureId);
    return action(true, 'OK', accepted);
  }

  public step(dt = BREAKTHROUGH_FIXED_STEP_SECONDS): void {
    if (Math.abs(dt - BREAKTHROUGH_FIXED_STEP_SECONDS) > Number.EPSILON) {
      throw new RangeError('BreakthroughRuntime requires a fixed 50ms step.');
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
    this.coreHitThisTick = false;
    this.towerHitThisTick = false;
    this.decrementCooldowns();
    const before = this.control.getSnapshot();
    this.releaseDeadSquadReservations(before);
    const strikes = this.collectStructureStrikeIntents(before);
    this.control.step(dt);
    const afterSquadCombat = this.control.getSnapshot();
    this.recordSquadDamageDiff(before, afterSquadCombat);
    this.settleDueTowerProjectiles();
    this.releaseDeadSquadReservations(this.control.getSnapshot());
    this.applyStructureStrikes(strikes);
    this.redirectDestroyedTowerTasks();
    this.updatePlayerTasks();
    this.updateDefenderAI();
    this.updateTowerAttack();
    this.control.drainCommandResults();
    this.evaluateResult();
  }

  public getSnapshot(): Readonly<BreakthroughSnapshot> {
    const control = this.control.getSnapshot();
    const playerVisibleEnemies = visibleEnemySquads(
      control.squads,
      'BLUE',
      this.map.navigation,
      [],
      { requireLineOfSight: true },
    );
    const defenderVisiblePlayers = visibleEnemySquads(
      control.squads,
      'RED',
      this.map.navigation,
      [],
      { requireLineOfSight: true },
    );
    const visibleForPlayer = control.squads.filter((squad) => squad.faction === 'BLUE'
      || playerVisibleEnemies.some((enemy) => enemy.squadId === squad.squadId));
    return deepFreeze({
      modeId: BREAKTHROUGH_MODE_ID,
      configId: this.config.configId,
      configVersion: this.config.configVersion,
      rulesBuildId: BREAKTHROUGH_RULES_BUILD_ID,
      rulesBuildHash: BREAKTHROUGH_RULES_BUILD_HASH,
      matchId: this.matchId,
      snapshotSequence: this.snapshotSequence,
      mapId: this.map.binding.mapId,
      layoutId: this.map.binding.layoutId,
      mapLayoutVersion: this.map.binding.mapLayoutVersion,
      contentHash: this.map.binding.contentHash,
      mapHash: this.map.binding.contentHash,
      tick: this.tick,
      fixedStepSeconds: BREAKTHROUGH_FIXED_STEP_SECONDS,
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
      playerVisibleSquads: visibleForPlayer.map(cloneSquad),
      defenderVisiblePlayerSquads: defenderVisiblePlayers.map(cloneSquad),
      structures: [...this.structures.values()].map(cloneStructure),
      tasks: [...this.tasks.values()].map((task) => cloneTask(
        task,
        control.squads.find((squad) => squad.squadId === task.squadId)?.position ?? { x: 0, y: 0 },
        this.tick,
      )),
      defenderTasks: [...this.defenderPlans.values()].map(cloneDefenderTask),
      pendingProjectiles: [...this.pendingProjectiles.values()].map(cloneProjectile),
      reserveRoster: this.remainingRoster(),
      selectedRole: this.selectedRole,
      rallyRemaining: this.rallyRemaining,
      result: this.result ? { ...this.result } : null,
    });
  }

  public getPresentationSnapshot(): Readonly<BreakthroughPresentationSnapshot> {
    const snapshot = this.getSnapshot();
    const taskBySquad = new Map(snapshot.tasks.map((task) => [task.squadId, task.strategicTarget] as const));
    const visibleIds = new Set(snapshot.playerVisibleSquads.map((squad) => squad.squadId));
    const visibleSquadById = new Map(snapshot.playerVisibleSquads.map((squad) => [squad.squadId, squad] as const));
    const units = snapshot.playerVisibleSquads.flatMap((squad) => squad.memberIds.map(
      (unitId, formationIndex): BreakthroughPresentationUnit => ({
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
        visible: visibleIds.has(squad.squadId),
        strategicTarget: taskBySquad.get(squad.squadId) ?? null,
        facing: squadFacing(squad, visibleSquadById),
        animationIntent: squadAnimationIntent(squad),
      }),
    ));
    return deepFreeze({
      protocolVersion: 1 as const,
      modeId: BREAKTHROUGH_MODE_ID,
      configId: snapshot.configId,
      configVersion: snapshot.configVersion,
      rulesBuildId: snapshot.rulesBuildId,
      rulesBuildHash: snapshot.rulesBuildHash,
      matchId: snapshot.matchId,
      snapshotSequence: snapshot.snapshotSequence,
      tick: snapshot.tick,
      fixedStepSeconds: BREAKTHROUGH_FIXED_STEP_SECONDS,
      mapId: snapshot.mapId,
      layoutId: snapshot.layoutId,
      mapLayoutVersion: snapshot.mapLayoutVersion,
      contentHash: snapshot.contentHash,
      mapHash: snapshot.mapHash,
      coordinateContract: structuredClone(this.map.binding.coordinateMapping),
      phase: snapshot.phase,
      preparationRemainingSeconds: snapshot.preparationRemainingSeconds,
      phaseTimer: phaseTimer(snapshot, this.config),
      combatTimer: {
        elapsedSeconds: snapshot.combatElapsedSeconds,
        remainingSeconds: snapshot.combatRemainingSeconds,
      },
      playerFaction: 'BLUE' as const,
      aiFaction: 'RED' as const,
      activeDeploymentZones: Object.values(this.map.binding.deploymentZones)
        .map((zone) => ({
          ...zone,
          center: clonePoint(zone.center),
          legalPlacementRadius: snapshot.selectedRole
            ? Math.max(0, zone.radius - G1_ROLE_DEFINITIONS[snapshot.selectedRole].radius)
            : zone.radius,
        })),
      remainingDeploymentRoster: snapshot.reserveRoster.map((entry) => ({ ...entry })),
      units,
      visibleEnemyUnits: units.filter((unit) => unit.faction === 'RED'),
      structures: snapshot.structures.map((structure) => ({ ...structure, position: clonePoint(structure.position) })),
      pendingProjectiles: snapshot.pendingProjectiles.map((projectile) => ({ ...projectile })),
      selectedRole: snapshot.selectedRole,
      rally: {
        mode: this.rallySelectionActive ? 'SELECTING_TARGET' as const : 'IDLE' as const,
        remaining: snapshot.rallyRemaining,
        selectableTargets: snapshot.structures
          .filter((structure) => structure.status === 'ACTIVE')
          .map((structure) => structure.structureId),
        squadTasks: snapshot.tasks.map((task) => ({
          squadId: task.squadId,
          structureId: task.strategicTarget,
          stationId: task.stationId,
          station: task.station ? clonePoint(task.station) : null,
          stationFormationLayer: task.stationFormationLayer,
          waitingForStation: task.failureReason === 'ATTACK_STATION_OCCUPIED',
          actualPosition: clonePoint(task.actualPosition),
          candidateCount: task.stationCandidateCount,
          candidateRejections: { ...task.stationRejections },
          waitingSinceTick: task.waitingSinceTick,
          waitingDurationSeconds: task.waitingDurationSeconds,
          waitingPosition: task.waitingPosition ? clonePoint(task.waitingPosition) : null,
          lastProgressTick: task.lastProgressTick,
          lastProgressSeconds: task.lastProgressSeconds,
          lastReassignmentTrigger: task.lastReassignmentTrigger,
          structureHitCount: task.structureHitCount,
        })),
      },
      result: snapshot.result ? { ...snapshot.result } : null,
    });
  }

  public getEvents(afterSequence = 0): Readonly<{
    matchId: string;
    afterSequence: number;
    latestSequence: number;
    events: readonly Readonly<BreakthroughEvent>[];
  }> {
    if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) {
      throw new RangeError('afterSequence must be a non-negative safe integer.');
    }
    return deepFreeze({
      matchId: this.matchId,
      afterSequence,
      latestSequence: this.eventSequence,
      events: this.events.filter((event) => event.sequence > afterSequence).map(cloneEvent),
    });
  }

  public getMapBinding(): Readonly<BreakthroughMapBindingDefinition> {
    return this.map.binding;
  }

  private createMatch(): void {
    this.matchSequence += 1;
    this.matchId = `breakthrough-${Date.now().toString(36)}-${this.matchSequence}`;
    this.phase = 'PREPARATION';
    this.tick = 0;
    this.preparationTicks = 0;
    this.combatTicks = 0;
    this.snapshotSequence = 0;
    this.eventSequence = 0;
    this.commandSequence = 0;
    this.projectileSequence = 0;
    this.selectedRole = null;
    this.rallySelectionActive = false;
    this.rallyRemaining = 1;
    this.towerCooldownTicks = 0;
    this.towerTargetSquadId = null;
    this.result = null;
    this.coreHitThisTick = false;
    this.towerHitThisTick = false;
    this.stationReservationRevision = 0;
    this.tasks.clear();
    this.defenderPlans.clear();
    this.deployedPlayerSquadIds.clear();
    this.consumedDeployCommandIds.clear();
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
    this.createDefenderPlans(fixture.initialSquads);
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
      id: `${BREAKTHROUGH_MODE_ID}_CONTROL_FIXTURE`,
      label: 'NO328 Breakthrough B0 Control Fixture',
      fixedStepSeconds: BREAKTHROUGH_FIXED_STEP_SECONDS,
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

  private createDefenderPlans(squads: readonly Readonly<SquadState>[]): void {
    for (const squad of squads) {
      const reserve = squad.squadId.includes('reserve');
      const assignment: BreakthroughDefenderAssignmentKind = reserve
        ? 'RESERVE'
        : squad.squadId.includes('front') ? 'GARRISON_FRONT' : 'GARRISON_CORE';
      this.defenderPlans.set(squad.squadId, {
        squadId: squad.squadId,
        home: clonePoint(squad.rally),
        reserve,
        assignment,
        assignmentAnchor: clonePoint(squad.rally),
        assignmentStartedTick: 0,
        temporaryTargetSquadId: null,
        pursuitOrigin: null,
        pursuitTicks: 0,
        engagementState: 'ADVANCING',
        reacquireBlockedTargetSquadId: null,
        returnAnchor: null,
      });
    }
  }

  private startCombat(): void {
    if (this.phase !== 'PREPARATION') return;
    this.phase = 'COMBAT';
    this.selectedRole = null;
    this.rallySelectionActive = false;
    this.record('PHASE_CHANGED', { phase: 'COMBAT' });
  }

  private decrementCooldowns(): void {
    this.towerCooldownTicks = Math.max(0, this.towerCooldownTicks - 1);
    for (const [squadId, ticks] of this.structureCooldownTicks) {
      this.structureCooldownTicks.set(squadId, Math.max(0, ticks - 1));
    }
  }

  private collectStructureStrikeIntents(snapshot: Readonly<VillageControlState>): StructureStrikeIntent[] {
    const intents: StructureStrikeIntent[] = [];
    for (const squad of snapshot.squads) {
      if (!squad.alive || squad.faction !== 'BLUE' || (this.structureCooldownTicks.get(squad.squadId) ?? 0) > 0) continue;
      const task = this.tasks.get(squad.squadId);
      if (!task || task.temporaryTargetSquadId || task.engagementState !== 'ADVANCING') continue;
      const directThreat = snapshot.squads.some((candidate) => candidate.alive
        && candidate.faction !== squad.faction
        && canSquadAttack(squad, candidate, this.map.navigation));
      // HOLD's shared ControlSimulation combat may attack a direct threat this
      // step. Do not also author a structure strike for the same squad/tick.
      if (directThreat) continue;
      const structure = this.structure(task.strategicTarget);
      if (structure.status !== 'ACTIVE' || !this.isAtAssignedAttackStation(squad, task)) continue;
      intents.push({
        squadId: squad.squadId,
        structureId: task.strategicTarget,
        baseDamage: G1_ROLE_DEFINITIONS[squad.role].baseDamage,
      });
      this.structureCooldownTicks.set(
        squad.squadId,
        Math.max(1, Math.round(G1_ROLE_DEFINITIONS[squad.role].attackInterval / BREAKTHROUGH_FIXED_STEP_SECONDS)),
      );
      this.record('ATTACK_STARTED', {
        sourceKind: 'SQUAD',
        structureId: task.strategicTarget,
      }, squad.squadId, task.strategicTarget);
    }
    return intents;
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

  private settleDueTowerProjectiles(): void {
    const due = [...this.pendingProjectiles.values()]
      .filter((projectile) => projectile.hitTick <= this.tick)
      .sort((left, right) => left.hitTick - right.hitTick || left.attackId.localeCompare(right.attackId));
    for (const projectile of due) {
      this.pendingProjectiles.delete(projectile.attackId);
      const target = this.control.getSnapshot().squads
        .find((squad) => squad.squadId === projectile.targetSquadId);
      if (!target?.alive || this.phase !== 'COMBAT') {
        this.record('TOWER_PROJECTILE_CANCELLED', {
          reason: target?.alive ? 'MATCH_ENDED' : 'TARGET_DEAD',
          hitTick: projectile.hitTick,
        }, undefined, 'TOWER_01', projectile.attackId, projectile.targetSquadId);
        continue;
      }
      const damage = this.control.systemApplyOrdinaryDamage(
        projectile.targetSquadId,
        projectile.baseDamage,
      );
      if (!damage.applied) continue;
      this.record('TOWER_PROJECTILE_HIT', {
        launchTick: projectile.launchTick,
        hitTick: projectile.hitTick,
        damage: damage.resolvedDamage,
        hpBefore: damage.hpBefore,
        hpAfter: damage.hpAfter,
      }, projectile.targetSquadId, 'TOWER_01', projectile.attackId, projectile.targetSquadId);
      this.record('SQUAD_HIT', {
        sourceKind: 'TOWER_01',
        damage: damage.resolvedDamage,
        hpBefore: damage.hpBefore,
        hpAfter: damage.hpAfter,
      }, projectile.targetSquadId, undefined, projectile.attackId);
      if (damage.killed) this.record('SQUAD_DIED', { sourceKind: 'TOWER_01' }, projectile.targetSquadId);
    }
  }

  private applyStructureStrikes(strikes: readonly StructureStrikeIntent[]): void {
    for (const strike of strikes) {
      const structure = this.structure(strike.structureId);
      if (structure.status !== 'ACTIVE') continue;
      const damage = resolveOrdinaryDamage(strike.baseDamage, this.config.ordinaryDamageMultiplier);
      const hpBefore = structure.hp;
      structure.hp = Math.max(0, structure.hp - damage.resolvedDamage);
      const task = this.tasks.get(strike.squadId);
      if (task) {
        task.structureHitCount += 1;
        task.lastProgressTick = this.tick;
      }
      if (structure.structureId === 'TOWER_01') this.towerHitThisTick = true;
      else this.coreHitThisTick = true;
      this.record('STRUCTURE_HIT', {
        baseDamage: damage.baseDamage,
        multiplier: damage.multiplier,
        damage: damage.resolvedDamage,
        hpBefore,
        hpAfter: structure.hp,
      }, strike.squadId, strike.structureId);
      if (structure.hp <= 0) {
        structure.status = 'DESTROYED';
        this.record('STRUCTURE_DESTROYED', {}, strike.squadId, strike.structureId);
        if (structure.structureId === 'TOWER_01') this.towerTargetSquadId = null;
      }
    }
  }

  private redirectDestroyedTowerTasks(): void {
    if (this.structure('TOWER_01').status !== 'DESTROYED') return;
    const snapshot = this.control.getSnapshot();
    const redirected: Array<{ squad: Readonly<SquadState>; task: MutableTaskState }> = [];
    for (const task of [...this.tasks.values()].sort((left, right) => left.squadId.localeCompare(right.squadId))) {
      if (task.strategicTarget !== 'TOWER_01') continue;
      this.releaseStationReservation(task, 'TARGET_DESTROYED');
      this.finishStationWaiting(task);
      task.strategicTarget = 'CORE_01';
      task.temporaryTargetSquadId = null;
      task.pursuitOrigin = null;
      task.pursuitTicks = 0;
      task.engagementState = 'ADVANCING';
      task.reacquireBlockedTargetSquadId = null;
      task.returnAnchor = null;
      task.failureReason = null;
      task.waitingPosition = null;
      task.lastReassignmentTrigger = 'TARGET_DESTROYED';
      const squad = snapshot.squads.find((candidate) => candidate.squadId === task.squadId);
      if (squad?.alive) redirected.push({ squad, task });
    }
    this.resumeStrategicTasksBatch(redirected, snapshot, 'CORE_01', 'strategic-task');
  }

  private updatePlayerTasks(): void {
    const snapshot = this.control.getSnapshot();
    const stationRetryQueue: Array<{
      task: MutableTaskState;
      squad: Readonly<SquadState>;
      trigger: string;
    }> = [];
    const visibleEnemies = visibleEnemySquads(
      snapshot.squads,
      'BLUE',
      this.map.navigation,
      [],
      { requireLineOfSight: true },
    );
    for (const task of this.tasks.values()) {
      const squad = snapshot.squads.find((candidate) => candidate.squadId === task.squadId);
      if (!squad?.alive) {
        this.releaseStationReservation(task, 'SQUAD_DIED');
        continue;
      }
      if (task.engagementState === 'RETURNING_TO_TASK') {
        const anchor = task.returnAnchor;
        if (anchor && pointDistance(squad.position, anchor) > STATION_ARRIVAL_EPSILON) {
          if (squad.order === 'IDLE' || squad.order === 'HOLDING') {
            this.issueMove(this.playerPort, squad.squadId, anchor, 'return-to-strategic-task');
          }
          continue;
        }
        task.engagementState = 'ADVANCING';
        task.reacquireBlockedTargetSquadId = null;
        task.returnAnchor = null;
        this.record('ORDER_CHANGED', {
          reason: 'RETURN_TO_TASK_COMPLETE',
          strategicTarget: task.strategicTarget,
        }, task.squadId, task.strategicTarget);
        this.resumeStrategicTask(task, snapshot);
        // Reacquisition starts on a later fixed step, after the squad has
        // observably rejoined its strategic route.
        continue;
      }
      if (task.temporaryTargetSquadId) {
        const target = visibleEnemies.find((candidate) => candidate.squadId === task.temporaryTargetSquadId);
        if (!target?.alive) {
          this.clearPursuitAndResume(task, snapshot, 'TARGET_INVALID');
          continue;
        }
        const inAttackRange = canSquadAttack(squad, target, this.map.navigation);
        if (!inAttackRange) task.pursuitTicks += 1;
        const pursuitDistance = task.pursuitOrigin === null
          ? 0
          : pointDistance(task.pursuitOrigin, squad.position);
        if (shouldEndLocalPursuit(task.pursuitTicks, pursuitDistance, this.config)) {
          this.beginPlayerReturnToTask(
            task,
            squad,
            task.pursuitTicks >= this.config.pursuit.maxTicks
              ? 'PURSUIT_TIME_LIMIT'
              : 'PURSUIT_DISTANCE_LIMIT',
          );
        }
        continue;
      }
      const structure = this.structure(task.strategicTarget);
      if (structure.status === 'DESTROYED') {
        if (task.strategicTarget === 'TOWER_01') {
          task.strategicTarget = 'CORE_01';
          this.resumeStrategicTask(task, snapshot);
        }
        continue;
      }
      if ((squad.order === 'IDLE' || squad.order === 'HOLDING')
        && this.hasBetterRangedStation(task, squad, snapshot)) {
        this.releaseStationReservation(task, 'PREFERRED_RANGED_REASSIGNMENT');
        stationRetryQueue.push({ task, squad, trigger: 'PREFERRED_RANGED_BECAME_AVAILABLE' });
        continue;
      }
      if (this.isAtAssignedAttackStation(squad, task)) {
        if (squad.order !== 'HOLDING') this.issueHold(this.playerPort, squad.squadId, 'structure-station');
        continue;
      }
      const candidate = visibleEnemies
        .filter((enemy) => pointDistance(squad.position, enemy.position)
          <= G1_ROLE_DEFINITIONS[squad.role].attackRange + this.config.pursuit.maxDistanceFromOrigin)
        .sort((left, right) => pointDistance(squad.position, left.position) - pointDistance(squad.position, right.position)
          || left.squadId.localeCompare(right.squadId))[0];
      if (candidate) {
        this.releaseStationReservation(task, 'LOCAL_ENGAGEMENT');
        this.finishStationWaiting(task);
        task.failureReason = null;
        task.waitingPosition = null;
        task.stationRetryTick = 0;
        task.temporaryTargetSquadId = candidate.squadId;
        task.pursuitOrigin = clonePoint(squad.position);
        task.pursuitTicks = 0;
        task.engagementState = 'PURSUING';
        task.reacquireBlockedTargetSquadId = null;
        task.returnAnchor = null;
        this.issueAttack(this.playerPort, squad.squadId, candidate.squadId, 'player-local-engagement');
        continue;
      }
      const stationRetryDue = task.failureReason !== 'ATTACK_STATION_OCCUPIED'
        || task.stationRetryRevision !== this.stationReservationRevision
        || this.tick >= task.stationRetryTick;
      if ((squad.order === 'IDLE' || squad.order === 'HOLDING')
        && task.failureReason !== 'UNREACHABLE_ATTACK_STATION'
        && stationRetryDue) {
        stationRetryQueue.push({
          task,
          squad,
          trigger: task.stationRetryRevision !== this.stationReservationRevision
            ? 'RESERVATION_REVISION_CHANGED'
            : task.failureReason === 'ATTACK_STATION_OCCUPIED'
              ? 'DETERMINISTIC_RETRY_TIMER'
              : 'TASK_RESUME',
        });
      }
    }
    for (const { task, trigger } of stationRetryQueue
      .sort((left, right) => this.compareStationAssignmentPriority(
        left.squad,
        right.squad,
        left.task.strategicTarget,
      ))) {
      this.resumeStrategicTask(task, snapshot, `station-retry:${trigger}`);
    }
  }

  private clearPursuitAndResume(
    task: MutableTaskState,
    snapshot: Readonly<VillageControlState>,
    reason: string,
  ): void {
    task.temporaryTargetSquadId = null;
    task.pursuitOrigin = null;
    task.pursuitTicks = 0;
    task.engagementState = 'ADVANCING';
    task.reacquireBlockedTargetSquadId = null;
    task.returnAnchor = null;
    this.record('ORDER_CHANGED', { reason, strategicTarget: task.strategicTarget }, task.squadId, task.strategicTarget);
    this.resumeStrategicTask(task, snapshot);
  }

  private beginPlayerReturnToTask(
    task: MutableTaskState,
    squad: Readonly<SquadState>,
    reason: 'PURSUIT_TIME_LIMIT' | 'PURSUIT_DISTANCE_LIMIT',
  ): void {
    const pursuedSquadId = task.temporaryTargetSquadId;
    const anchor = task.pursuitOrigin ? clonePoint(task.pursuitOrigin) : clonePoint(squad.position);
    task.temporaryTargetSquadId = null;
    task.pursuitOrigin = null;
    task.pursuitTicks = 0;
    task.engagementState = 'RETURNING_TO_TASK';
    task.reacquireBlockedTargetSquadId = pursuedSquadId;
    task.returnAnchor = anchor;
    this.record('ORDER_CHANGED', {
      reason,
      strategicTarget: task.strategicTarget,
      reacquireBlockedTargetSquadId: pursuedSquadId,
      returnAnchor: clonePoint(anchor),
    }, task.squadId, task.strategicTarget);
    this.issueMove(this.playerPort, squad.squadId, anchor, 'return-to-strategic-task');
  }

  private resumeStrategicTask(
    task: MutableTaskState,
    snapshot: Readonly<VillageControlState>,
    source = 'strategic-task',
    ignoredPhysicalSquadIds: ReadonlySet<string> = new Set(),
    stationPathCache: StationPathCache = new Map(),
  ): StationAssignmentResult {
    const squad = snapshot.squads.find((candidate) => candidate.squadId === task.squadId);
    if (!squad?.alive) return 'UNREACHABLE';
    const knownReachable = task.failureReason === 'ATTACK_STATION_OCCUPIED';
    const assignment = this.reserveBestReachableStation(
      squad,
      task.strategicTarget,
      snapshot,
      ignoredPhysicalSquadIds,
      stationPathCache,
      knownReachable,
      source,
    );
    if (assignment === 'UNREACHABLE') {
      this.releaseStationReservation(task, 'NO_LEGAL_STATION');
      this.finishStationWaiting(task);
      task.station = null;
      task.stationId = null;
      task.stationFormationLayer = null;
      task.waitingPosition = null;
      task.failureReason = 'UNREACHABLE_ATTACK_STATION';
      task.lastReassignmentTrigger = source;
      if (squad.order !== 'HOLDING') this.issueHold(this.playerPort, squad.squadId, 'unreachable');
      return assignment;
    }
    if (assignment === 'WAITING') {
      const newlyWaiting = task.failureReason !== 'ATTACK_STATION_OCCUPIED';
      task.station = null;
      task.stationId = null;
      task.stationFormationLayer = null;
      task.failureReason = 'ATTACK_STATION_OCCUPIED';
      task.stationRetryRevision = this.stationReservationRevision;
      task.stationRetryTick = this.tick + 10;
      task.lastReassignmentTrigger = source;
      if (task.waitingSinceTick === null) task.waitingSinceTick = this.tick;
      const waitingPosition = this.moveWaitingSquadClearOfFrontage(task, squad, snapshot);
      if (newlyWaiting) {
        this.record('STRUCTURE_STATION_WAITING', {
          structureId: task.strategicTarget,
          reason: 'NO_UNOCCUPIED_LEGAL_STATION',
          candidateCount: task.stationCandidateCount,
          rejectedCandidates: { ...task.stationRejections },
          waitingPosition: waitingPosition ? clonePoint(waitingPosition) : null,
          reassignmentTrigger: source,
        }, squad.squadId, task.strategicTarget);
      }
      return assignment;
    }
    const reservation = this.squadStationReservations.get(squad.squadId);
    if (!reservation) throw new Error(`Missing station reservation for ${squad.squadId}.`);
    task.stationId = reservation.candidateId;
    task.station = clonePoint(reservation.position);
    task.stationFormationLayer = reservation.formationLayer;
    this.finishStationWaiting(task);
    task.waitingPosition = null;
    task.failureReason = null;
    task.stationRetryRevision = this.stationReservationRevision;
    task.stationRetryTick = 0;
    task.lastProgressTick = this.tick;
    task.lastReassignmentTrigger = source;
    this.issueMove(this.playerPort, squad.squadId, reservation.position, source, {
      attackStationId: reservation.candidateId,
      structureId: reservation.structureId,
      stationBand: reservation.band,
      stationFormationLayer: reservation.formationLayer,
    });
    return assignment;
  }

  private resumeStrategicTasksBatch(
    entries: readonly Readonly<{ squad: Readonly<SquadState>; task: MutableTaskState }>[],
    snapshot: Readonly<VillageControlState>,
    structureId: BreakthroughStructureId,
    source: string,
    stationPathCache: StationPathCache = new Map(),
  ): number {
    const ordered = [...entries]
      .filter((entry) => entry.squad.alive && entry.task.strategicTarget === structureId)
      .sort((left, right) => this.compareStationAssignmentPriority(left.squad, right.squad, structureId));
    const ignoredPhysicalSquadIds = new Set(ordered.map((entry) => entry.squad.squadId));
    let accepted = 0;
    for (const { task } of ordered) {
      const assignment = this.resumeStrategicTask(
        task,
        snapshot,
        source,
        ignoredPhysicalSquadIds,
        stationPathCache,
      );
      if (assignment !== 'UNREACHABLE') accepted += 1;
    }
    return accepted;
  }

  private hasReachableStation(
    squad: Readonly<SquadState>,
    structureId: BreakthroughStructureId,
    stationPathCache: StationPathCache,
  ): boolean {
    return this.orderedStationGeometry(squad, structureId).some((entry) =>
      this.stationPath(squad, entry, stationPathCache).length > 0);
  }

  private compareStationAssignmentPriority(
    left: Readonly<SquadState>,
    right: Readonly<SquadState>,
    structureId: BreakthroughStructureId,
  ): number {
    const leftIsRanged = left.role === 'archer' ? 1 : 0;
    const rightIsRanged = right.role === 'archer' ? 1 : 0;
    return leftIsRanged - rightIsRanged
      || this.stationGeometry(left.role, structureId).length
        - this.stationGeometry(right.role, structureId).length
      || left.squadId.localeCompare(right.squadId);
  }

  private hasBetterRangedStation(
    task: Readonly<MutableTaskState>,
    squad: Readonly<SquadState>,
    snapshot: Readonly<VillageControlState>,
  ): boolean {
    const reservation = this.squadStationReservations.get(squad.squadId);
    if (squad.role !== 'archer'
      || reservation?.formationLayer !== 'RANGED_FRONT_FALLBACK'
      || reservation.structureId !== task.strategicTarget) return false;
    const pathCache: StationPathCache = new Map();
    return this.orderedStationGeometry(squad, task.strategicTarget)
      .filter((candidate) => candidate.formationLayer === 'RANGED_REAR')
      .some((candidate) => this.stationSpaceRejection(candidate, squad, snapshot, new Set()) === null
        && this.stationPath(squad, candidate, pathCache).length > 0);
  }

  private moveWaitingSquadClearOfFrontage(
    task: MutableTaskState,
    squad: Readonly<SquadState>,
    snapshot: Readonly<VillageControlState>,
  ): Point | null {
    const existing = task.waitingPosition;
    const waitingPosition = existing && this.isWaitingPositionUsable(existing, task, squad, snapshot)
      ? existing
      : this.findWaitingPosition(task, squad, snapshot);
    task.waitingPosition = waitingPosition ? clonePoint(waitingPosition) : null;
    if (!waitingPosition) {
      if (squad.order !== 'HOLDING') this.issueHold(this.playerPort, squad.squadId, 'structure-station-wait-no-clearance');
      return null;
    }
    if (pointDistance(squad.position, waitingPosition) <= STATION_ARRIVAL_EPSILON) {
      if (squad.order !== 'HOLDING') this.issueHold(this.playerPort, squad.squadId, 'structure-station-wait-clear');
      return waitingPosition;
    }
    this.issueMove(this.playerPort, squad.squadId, waitingPosition, 'structure-station-wait-clearance', {
      structureId: task.strategicTarget,
      waitingPosition: clonePoint(waitingPosition),
      candidateCount: task.stationCandidateCount,
      rejectedCandidates: { ...task.stationRejections },
    });
    return waitingPosition;
  }

  private findWaitingPosition(
    task: Readonly<MutableTaskState>,
    squad: Readonly<SquadState>,
    snapshot: Readonly<VillageControlState>,
  ): Point | null {
    const structure = this.map.binding.structures[task.strategicTarget];
    const role = G1_ROLE_DEFINITIONS[squad.role];
    const outwardDepth = G1_ROLE_DEFINITIONS.archer.attackRange
      + G1_ROLE_DEFINITIONS.shield.radius
      + OCCUPANCY_PADDING
      + STRUCTURE_WAIT_OUTWARD_PADDING;
    const seen = new Set<string>();
    for (const seed of structure.attackStations) {
      const boundary = this.closestStructureBoundaryPoint(task.strategicTarget, seed);
      const rawOutward = { x: seed.x - boundary.x, y: seed.y - boundary.y };
      const fallbackOutward = { x: seed.x - structure.center.x, y: seed.y - structure.center.y };
      const outward = normalizedPoint(pointLength(rawOutward) > Number.EPSILON ? rawOutward : fallbackOutward);
      if (!outward) continue;
      const tangent = { x: -outward.y, y: outward.x };
      for (const lateralStep of STRUCTURE_WAIT_LATERAL_STEPS) {
        const position = {
          x: boundary.x + outward.x * outwardDepth
            + tangent.x * STRUCTURE_WAIT_LATERAL_SPACING * lateralStep,
          y: boundary.y + outward.y * outwardDepth
            + tangent.y * STRUCTURE_WAIT_LATERAL_SPACING * lateralStep,
        };
        const key = `${position.x.toFixed(4)},${position.y.toFixed(4)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!isGroundPointWalkable(this.map.navigation, position, role.radius)) continue;
        if (!this.isWaitingPositionUsable(position, task, squad, snapshot)) continue;
        if (findGroundPath(this.map.navigation, squad.position, position, role.radius).length === 0) continue;
        return position;
      }
    }
    return null;
  }

  private isWaitingPositionUsable(
    position: Readonly<Point>,
    task: Readonly<MutableTaskState>,
    squad: Readonly<SquadState>,
    snapshot: Readonly<VillageControlState>,
  ): boolean {
    const role = G1_ROLE_DEFINITIONS[squad.role];
    if (!isGroundPointWalkable(this.map.navigation, position, role.radius)) return false;
    const playerRoles = [...new Set(BREAKTHROUGH_PLAYER_ROSTER.map((entry) => entry.role))];
    const attackCandidates = playerRoles.flatMap((candidateRole) =>
      this.stationGeometry(candidateRole, task.strategicTarget));
    const candidateClearance = role.radius + G1_ROLE_DEFINITIONS.shield.radius + OCCUPANCY_PADDING + 8;
    if (attackCandidates.some((candidate) =>
      pointDistance(position, candidate.position) < candidateClearance)) return false;
    for (const otherTask of this.tasks.values()) {
      if (otherTask.squadId === squad.squadId || !otherTask.waitingPosition) continue;
      const otherSquad = snapshot.squads.find((candidate) => candidate.squadId === otherTask.squadId);
      if (!otherSquad?.alive) continue;
      if (pointDistance(position, otherTask.waitingPosition)
        < role.radius + G1_ROLE_DEFINITIONS[otherSquad.role].radius + OCCUPANCY_PADDING) return false;
    }
    return !snapshot.squads.some((occupant) => occupant.alive
      && occupant.faction === squad.faction
      && occupant.squadId !== squad.squadId
      && pointDistance(position, occupant.position)
        < role.radius + G1_ROLE_DEFINITIONS[occupant.role].radius + OCCUPANCY_PADDING);
  }

  private finishStationWaiting(task: MutableTaskState): void {
    if (task.waitingSinceTick !== null) {
      task.accumulatedWaitingTicks += Math.max(0, this.tick - task.waitingSinceTick);
      task.waitingSinceTick = null;
    }
  }

  private reserveBestReachableStation(
    squad: Readonly<SquadState>,
    structureId: BreakthroughStructureId,
    snapshot: Readonly<VillageControlState>,
    ignoredPhysicalSquadIds: ReadonlySet<string>,
    stationPathCache: StationPathCache,
    knownReachable: boolean,
    reassignmentTrigger: string,
  ): StationAssignmentResult {
    const existing = this.squadStationReservations.get(squad.squadId);
    if (existing?.structureId === structureId) return 'ASSIGNED';
    if (existing) {
      const task = this.tasks.get(squad.squadId);
      if (task) this.releaseStationReservation(task, 'TARGET_CHANGED');
    }
    const geometry = this.orderedStationGeometry(squad, structureId);
    const taskState = this.tasks.get(squad.squadId);
    taskDiagnostics(taskState, geometry.length, emptyStationRejections());
    const rejectionCounts = emptyStationRejections();
    const reachableRangedRearExists = squad.role === 'archer'
      && geometry.some((entry) => entry.formationLayer === 'RANGED_REAR'
        && this.stationPath(squad, entry, stationPathCache).length > 0);
    let candidate: StructureStationCandidate | null = null;
    for (const entry of geometry) {
      if (entry.formationLayer === 'RANGED_FRONT_FALLBACK' && reachableRangedRearExists) {
        rejectionCounts.roleFallbackDeferred += 1;
        continue;
      }
      const spaceRejection = this.stationSpaceRejection(
        entry,
        squad,
        snapshot,
        ignoredPhysicalSquadIds,
      );
      if (spaceRejection === 'RESERVED') {
        rejectionCounts.reserved += 1;
        continue;
      }
      if (spaceRejection === 'FRIENDLY_OCCUPIED') {
        rejectionCounts.friendlyOccupied += 1;
        continue;
      }
      const path = this.stationPath(squad, entry, stationPathCache);
      if (path.length === 0) {
        rejectionCounts.unreachable += 1;
        continue;
      }
      candidate = { ...entry, pathDistance: pathDistance(squad.position, path) };
      break;
    }
    taskDiagnostics(taskState, geometry.length, rejectionCounts);
    if (!candidate) {
      if (knownReachable) return 'WAITING';
      const reachable = geometry.some((entry) => this.stationPath(squad, entry, stationPathCache).length > 0);
      return reachable ? 'WAITING' : 'UNREACHABLE';
    }
    const reservation: StructureStationReservation = {
      candidateId: candidate.candidateId,
      structureId,
      squadId: squad.squadId,
      role: squad.role,
      position: clonePoint(candidate.position),
      band: candidate.band,
      formationLayer: candidate.formationLayer,
    };
    this.stationReservations.set(candidate.candidateId, reservation);
    this.squadStationReservations.set(squad.squadId, reservation);
    this.stationReservationRevision += 1;
    this.record('STRUCTURE_STATION_ASSIGNED', {
      candidateId: candidate.candidateId,
      structureId,
      role: squad.role,
      band: candidate.band,
      formationLayer: candidate.formationLayer,
      position: clonePoint(candidate.position),
      pathDistance: candidate.pathDistance,
      candidateCount: geometry.length,
      rejectedCandidates: { ...rejectionCounts },
      waitedTicks: taskState?.waitingSinceTick === null || taskState?.waitingSinceTick === undefined
        ? 0
        : this.tick - taskState.waitingSinceTick,
      reassignmentTrigger,
    }, squad.squadId, structureId);
    return 'ASSIGNED';
  }

  private stationPath(
    squad: Readonly<SquadState>,
    entry: Readonly<StructureStationGeometry>,
    cache: StationPathCache,
  ): readonly Point[] {
    const cacheKey = `${squad.squadId}:${squad.position.x.toFixed(4)},${squad.position.y.toFixed(4)}:${entry.candidateId}`;
    const cached = cache.get(cacheKey);
    if (cached !== undefined) return cached;
    const path = findGroundPath(
      this.map.navigation,
      squad.position,
      entry.position,
      G1_ROLE_DEFINITIONS[squad.role].radius,
    );
    cache.set(cacheKey, path);
    return path;
  }

  private orderedStationGeometry(
    squad: Readonly<SquadState>,
    structureId: BreakthroughStructureId,
  ): StructureStationGeometry[] {
    const geometry = [...this.stationGeometry(squad.role, structureId)];
    const role = G1_ROLE_DEFINITIONS[squad.role];
    const exclusionCounts = new Map<string, number>();
    if (squad.role !== 'archer') {
      for (const candidate of geometry) {
        exclusionCounts.set(candidate.candidateId, geometry.filter((other) =>
          other.candidateId !== candidate.candidateId
          && pointDistance(candidate.position, other.position)
            < role.radius * 2 + OCCUPANCY_PADDING).length);
      }
    }
    return geometry.sort((left, right) =>
      left.preference - right.preference
      // A narrow frontage can contain a valid endpoint/center/endpoint trio
      // where reserving the center excludes both endpoints, while the two
      // endpoints can coexist. Prefer the candidate that preserves the most
      // remaining capacity before considering travel distance. This keeps the
      // arbitration deterministic without relaxing collision, range, LOS, or
      // navigation checks.
      || (exclusionCounts.get(left.candidateId) ?? 0) - (exclusionCounts.get(right.candidateId) ?? 0)
      || pointDistance(squad.position, left.position) - pointDistance(squad.position, right.position)
      || left.candidateId.localeCompare(right.candidateId));
  }

  private stationGeometry(
    roleId: GameplayRole,
    structureId: BreakthroughStructureId,
  ): readonly StructureStationGeometry[] {
    const cacheKey = `${structureId}:${roleId}`;
    const cached = this.stationGeometryCache.get(cacheKey);
    if (cached) return cached;
    const role = G1_ROLE_DEFINITIONS[roleId];
    const structure = this.map.binding.structures[structureId];
    const band: StructureStationGeometry['band'] = roleId === 'archer' ? 'RANGED' : 'MELEE';
    const deduplicated = new Map<string, StructureStationGeometry>();
    structure.attackStations.forEach((seed, seedIndex) => {
      const boundary = this.closestStructureBoundaryPoint(structureId, seed);
      const rawOutward = { x: seed.x - boundary.x, y: seed.y - boundary.y };
      const fallbackOutward = { x: seed.x - structure.center.x, y: seed.y - structure.center.y };
      const outward = normalizedPoint(pointLength(rawOutward) > Number.EPSILON ? rawOutward : fallbackOutward);
      if (!outward) return;
      const tangent = { x: -outward.y, y: outward.x };
      const seedDepth = Math.max(role.radius, pointDistance(seed, boundary));
      const depths = roleId === 'archer'
        ? [
          Math.min(role.attackRange, role.attackRange * 0.72),
          Math.min(role.attackRange, role.attackRange * 0.55),
          seedDepth,
        ]
        : [seedDepth];
      depths.forEach((depth, depthIndex) => {
        for (const lateralStep of STRUCTURE_STATION_LATERAL_STEPS) {
          const position = {
            x: boundary.x + outward.x * depth
              + tangent.x * STRUCTURE_STATION_LATERAL_SPACING * lateralStep,
            y: boundary.y + outward.y * depth
              + tangent.y * STRUCTURE_STATION_LATERAL_SPACING * lateralStep,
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
              : depthIndex < 2
                ? 'RANGED_REAR'
                : 'RANGED_FRONT_FALLBACK',
            preference: depthIndex,
          });
        }
      });
    });
    const geometry = Object.freeze([...deduplicated.values()]
      .sort((left, right) => left.preference - right.preference
        || left.candidateId.localeCompare(right.candidateId))
      .map((candidate) => Object.freeze({ ...candidate, position: Object.freeze(clonePoint(candidate.position)) })));
    this.stationGeometryCache.set(cacheKey, geometry);
    return geometry;
  }

  private stationSpaceRejection(
    candidate: Readonly<StructureStationGeometry>,
    squad: Readonly<SquadState>,
    snapshot: Readonly<VillageControlState>,
    ignoredPhysicalSquadIds: ReadonlySet<string>,
  ): StationSpaceRejection {
    const role = G1_ROLE_DEFINITIONS[squad.role];
    for (const reservation of this.stationReservations.values()) {
      if (reservation.squadId === squad.squadId) continue;
      const otherRole = G1_ROLE_DEFINITIONS[reservation.role];
      if (reservation.candidateId === candidate.candidateId) return 'RESERVED';
      if (pointDistance(candidate.position, reservation.position)
        < role.radius + otherRole.radius + OCCUPANCY_PADDING) return 'RESERVED';
    }
    // A reservation is a future formation anchor. Enemy occupants are handled
    // by the normal local-engagement task, but an unreserved friendly squad
    // already standing at the anchor must not be hidden by a second logical
    // assignment to the same space.
    for (const occupant of snapshot.squads) {
      if (!occupant.alive
        || occupant.faction !== squad.faction
        || occupant.squadId === squad.squadId
        || ignoredPhysicalSquadIds.has(occupant.squadId)
        || this.squadStationReservations.has(occupant.squadId)) continue;
      const occupantRole = G1_ROLE_DEFINITIONS[occupant.role];
      if (pointDistance(candidate.position, occupant.position)
        < role.radius + occupantRole.radius + OCCUPANCY_PADDING) return 'FRIENDLY_OCCUPIED';
    }
    return null;
  }

  private isLegalStructureAttackPosition(
    roleId: GameplayRole,
    structureId: BreakthroughStructureId,
    position: Readonly<Point>,
  ): boolean {
    const role = G1_ROLE_DEFINITIONS[roleId];
    if (!isGroundPointWalkable(this.map.navigation, position, role.radius)) return false;
    if (this.distanceFromStructureBoundary(structureId, position) > role.attackRange + 1e-6) return false;
    const boundaryTarget = this.structureBoundaryOrigin(structureId, position);
    return hasGroundLineOfSight(this.lineOfSightMap, position, boundaryTarget, 0);
  }

  private isAtAssignedAttackStation(
    squad: Readonly<SquadState>,
    task: Readonly<MutableTaskState>,
  ): boolean {
    if (!task.station || !task.stationId) return false;
    const reservation = this.stationReservations.get(task.stationId);
    return reservation?.squadId === squad.squadId
      && reservation.structureId === task.strategicTarget
      && pointDistance(squad.position, task.station) <= STATION_ARRIVAL_EPSILON
      && this.isLegalStructureAttackPosition(squad.role, task.strategicTarget, squad.position);
  }

  private releaseStationReservation(task: MutableTaskState, reason: string): void {
    const reservation = this.squadStationReservations.get(task.squadId);
    if (reservation) {
      this.stationReservations.delete(reservation.candidateId);
      this.squadStationReservations.delete(task.squadId);
      this.stationReservationRevision += 1;
      this.record('STRUCTURE_STATION_RELEASED', {
        candidateId: reservation.candidateId,
        structureId: reservation.structureId,
        role: reservation.role,
        band: reservation.band,
        formationLayer: reservation.formationLayer,
        position: clonePoint(reservation.position),
        reason,
      }, task.squadId, reservation.structureId);
    }
    task.stationId = null;
    task.station = null;
    task.stationFormationLayer = null;
  }

  private releaseDeadSquadReservations(snapshot: Readonly<VillageControlState>): void {
    const aliveIds = new Set(snapshot.squads.filter((squad) => squad.alive).map((squad) => squad.squadId));
    for (const task of this.tasks.values()) {
      if (!aliveIds.has(task.squadId)) {
        this.releaseStationReservation(task, 'SQUAD_DIED');
        this.finishStationWaiting(task);
        task.waitingPosition = null;
      }
    }
  }

  private updateDefenderAI(): void {
    const snapshot = this.control.getSnapshot();
    const visiblePlayers = visibleEnemySquads(
      snapshot.squads,
      'RED',
      this.map.navigation,
      [],
      { requireLineOfSight: true },
    );
    const corePressure = this.coreHitThisTick || visiblePlayers.some((player) =>
      pointDistance(player.position, this.structure('CORE_01').position) <= this.config.tower.range);
    const towerPressure = this.towerHitThisTick;
    const frontPressure = visiblePlayers.some((player) =>
      pointDistance(player.position, this.map.binding.defenderAnchors.GARRISON_FRONT) <= DEFENDER_LOCAL_RESPONSE_RADIUS);
    this.assignReserves(snapshot, corePressure, towerPressure, frontPressure);

    for (const plan of this.defenderPlans.values()) {
      const squad = snapshot.squads.find((candidate) => candidate.squadId === plan.squadId);
      if (!squad?.alive) continue;
      if (plan.engagementState === 'RETURNING_TO_TASK') {
        const anchor = plan.returnAnchor ?? plan.assignmentAnchor;
        if (pointDistance(squad.position, anchor) > STATION_ARRIVAL_EPSILON) {
          if (squad.order === 'IDLE' || squad.order === 'HOLDING') {
            this.issueMove(this.defenderPort, squad.squadId, anchor, 'defender-return-to-assignment');
          }
          continue;
        }
        plan.engagementState = 'ADVANCING';
        plan.reacquireBlockedTargetSquadId = null;
        plan.returnAnchor = null;
        this.record('ORDER_CHANGED', {
          reason: 'RETURN_TO_TASK_COMPLETE',
          assignment: plan.assignment,
        }, squad.squadId);
        if (squad.order !== 'HOLDING') this.issueHold(this.defenderPort, squad.squadId, 'defender-return-complete');
        // Do not reacquire on the same fixed step that proves the return.
        continue;
      }
      const activeTarget = plan.temporaryTargetSquadId
        ? visiblePlayers.find((candidate) => candidate.squadId === plan.temporaryTargetSquadId)
        : undefined;
      if (activeTarget) {
        const inRange = canSquadAttack(squad, activeTarget, this.map.navigation);
        if (!inRange) plan.pursuitTicks += 1;
        const exceeded = shouldEndLocalPursuit(
          plan.pursuitTicks,
          plan.pursuitOrigin === null ? 0 : pointDistance(plan.pursuitOrigin, squad.position),
          this.config,
        );
        if (!exceeded) continue;
        this.beginDefenderReturnToTask(plan, squad);
        continue;
      } else if (plan.temporaryTargetSquadId) {
        plan.temporaryTargetSquadId = null;
        plan.pursuitOrigin = null;
        plan.pursuitTicks = 0;
        plan.engagementState = 'ADVANCING';
        plan.reacquireBlockedTargetSquadId = null;
        plan.returnAnchor = null;
      }

      const target = visiblePlayers
        .filter((player) => pointDistance(player.position, plan.assignmentAnchor) <= DEFENDER_LOCAL_RESPONSE_RADIUS)
        .sort((left, right) => pointDistance(squad.position, left.position) - pointDistance(squad.position, right.position)
          || left.squadId.localeCompare(right.squadId))[0];
      if (target) {
        plan.temporaryTargetSquadId = target.squadId;
        plan.pursuitOrigin = clonePoint(squad.position);
        plan.pursuitTicks = 0;
        plan.engagementState = 'PURSUING';
        plan.reacquireBlockedTargetSquadId = null;
        plan.returnAnchor = null;
        this.issueAttack(this.defenderPort, squad.squadId, target.squadId, 'defender-local-engagement');
      } else if (pointDistance(squad.position, plan.assignmentAnchor) > 2) {
        this.issueMove(this.defenderPort, squad.squadId, plan.assignmentAnchor, 'defender-assignment');
      } else if (squad.order !== 'HOLDING') {
        this.issueHold(this.defenderPort, squad.squadId, 'defender-hold');
      }
    }
  }

  private beginDefenderReturnToTask(plan: DefenderPlan, squad: Readonly<SquadState>): void {
    const pursuedSquadId = plan.temporaryTargetSquadId;
    plan.temporaryTargetSquadId = null;
    plan.pursuitOrigin = null;
    plan.pursuitTicks = 0;
    plan.engagementState = 'RETURNING_TO_TASK';
    plan.reacquireBlockedTargetSquadId = pursuedSquadId;
    plan.returnAnchor = clonePoint(plan.assignmentAnchor);
    this.record('ORDER_CHANGED', {
      reason: 'LOCAL_PURSUIT_LIMIT',
      assignment: plan.assignment,
      reacquireBlockedTargetSquadId: pursuedSquadId,
      returnAnchor: clonePoint(plan.returnAnchor),
    }, squad.squadId);
    this.issueMove(this.defenderPort, squad.squadId, plan.returnAnchor, 'defender-return-to-assignment');
  }

  private assignReserves(
    snapshot: Readonly<VillageControlState>,
    corePressure: boolean,
    towerPressure: boolean,
    frontPressure: boolean,
  ): void {
    const reserves = [...this.defenderPlans.values()]
      .filter((plan) => plan.reserve
        && snapshot.squads.some((squad) => squad.squadId === plan.squadId && squad.alive))
      .sort((left, right) => left.squadId.localeCompare(right.squadId));
    const desiredCount = corePressure ? 2 : towerPressure || frontPressure ? 1 : 0;
    const desiredKind: BreakthroughDefenderAssignmentKind = corePressure
      ? 'CORE_EMERGENCY'
      : desiredCount > 0 ? 'TOWER_RESPONSE' : 'RESERVE';
    const desiredAnchor = corePressure
      ? this.map.binding.defenderAnchors.GARRISON_CORE
      : desiredCount > 0 ? this.map.binding.defenderAnchors.GARRISON_FRONT
        : this.map.binding.defenderAnchors.RESERVE_ANCHOR;
    for (let index = 0; index < reserves.length; index += 1) {
      const plan = reserves[index];
      const shouldRespond = index < desiredCount;
      const nextKind = shouldRespond ? desiredKind : 'RESERVE';
      const nextAnchor = shouldRespond ? desiredAnchor : this.nearbyWalkable(
        this.map.binding.defenderAnchors.RESERVE_ANCHOR,
        index === 0 ? { x: -14, y: -10 } : { x: 14, y: 10 },
        snapshot.squads.find((squad) => squad.squadId === plan.squadId)?.role ?? 'infantry',
      );
      if (plan.assignment === nextKind && pointsEqual(plan.assignmentAnchor, nextAnchor)) continue;
      const heldLongEnough = this.tick - plan.assignmentStartedTick >= this.config.defenderMinimumAssignmentTicks;
      if (!corePressure && !heldLongEnough) continue;
      plan.assignment = nextKind;
      plan.assignmentAnchor = clonePoint(nextAnchor);
      plan.assignmentStartedTick = this.tick;
      plan.temporaryTargetSquadId = null;
      plan.pursuitOrigin = null;
      plan.pursuitTicks = 0;
      if (plan.engagementState === 'RETURNING_TO_TASK') {
        // Core emergency may redirect a returning reserve, but cannot bypass
        // the same-target reacquisition barrier before the new anchor is met.
        plan.returnAnchor = clonePoint(nextAnchor);
      } else {
        plan.engagementState = 'ADVANCING';
        plan.reacquireBlockedTargetSquadId = null;
        plan.returnAnchor = null;
      }
      this.issueMove(this.defenderPort, plan.squadId, nextAnchor, 'reserve-response');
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
    const attackId = `${this.matchId}:tower:${this.projectileSequence}`;
    const projectile: MutableProjectileState = {
      attackId,
      sourceStructureId: 'TOWER_01',
      targetSquadId: target.squadId,
      launchTick: this.tick,
      hitTick: this.tick + this.config.tower.projectileFlightTicks,
      baseDamage: this.config.tower.baseDamage,
      resolvedDamage: this.config.tower.resolvedDamage,
    };
    this.pendingProjectiles.set(attackId, projectile);
    this.towerCooldownTicks = this.config.tower.attackIntervalTicks;
    this.record('TOWER_PROJECTILE_LAUNCHED', {
      launchTick: projectile.launchTick,
      hitTick: projectile.hitTick,
      baseDamage: projectile.baseDamage,
      resolvedDamage: projectile.resolvedDamage,
      fixedTarget: true,
      physicalBallistics: false,
    }, undefined, 'TOWER_01', attackId, target.squadId);
  }

  private isTowerTargetLegal(target: Readonly<SquadState>): boolean {
    const role = G1_ROLE_DEFINITIONS[target.role];
    if (this.distanceFromStructureBoundary('TOWER_01', target.position) > this.config.tower.range + role.radius) {
      return false;
    }
    const origin = this.structureBoundaryOrigin('TOWER_01', target.position);
    return hasGroundLineOfSight(this.lineOfSightMap, origin, target.position, 0);
  }

  private structureBoundaryOrigin(structureId: BreakthroughStructureId, target: Readonly<Point>): Point {
    const closest = this.closestStructureBoundaryPoint(structureId, target);
    const minimum = pointDistance(closest, target);
    if (minimum <= Number.EPSILON) return closest;
    // Move the ray origin just outside the source footprint. The source tower's
    // own obstacle is also excluded, while every other blocker stays active.
    return {
      x: closest.x + ((target.x - closest.x) / minimum) * 0.5,
      y: closest.y + ((target.y - closest.y) / minimum) * 0.5,
    };
  }

  private distanceFromStructureBoundary(structureId: BreakthroughStructureId, point: Readonly<Point>): number {
    return pointDistance(this.closestStructureBoundaryPoint(structureId, point), point);
  }

  private closestStructureBoundaryPoint(structureId: BreakthroughStructureId, target: Readonly<Point>): Point {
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

  private evaluateResult(): void {
    const reason = resolveBreakthroughResultReason({
      coreDestroyed: this.structure('CORE_01').status === 'DESTROYED',
      livingPlayerSquads: this.livingPlayerSquads().length,
      reserveSquads: this.remainingRoster().length,
      timeExpired: this.combatTicks >= this.secondsToTicks(this.config.combatSeconds),
    });
    if (reason) this.finish(reason);
  }

  private finish(reason: BreakthroughResultReason): void {
    if (this.phase === 'RESULT') return;
    for (const projectile of [...this.pendingProjectiles.values()]
      .sort((left, right) => left.attackId.localeCompare(right.attackId))) {
      this.record('TOWER_PROJECTILE_CANCELLED', {
        reason: 'MATCH_ENDED',
        hitTick: projectile.hitTick,
      }, undefined, 'TOWER_01', projectile.attackId, projectile.targetSquadId);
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
    this.rallySelectionActive = false;
    this.record('RESULT', { ...this.result });
  }

  private livingPlayerSquads(): readonly Readonly<SquadState>[] {
    return this.control.getSnapshot().squads.filter((squad) => squad.faction === 'BLUE' && squad.alive);
  }

  private remainingRoster(): BreakthroughRosterEntry[] {
    return BREAKTHROUGH_PLAYER_ROSTER
      .filter((entry) => !this.deployedPlayerSquadIds.has(entry.squadId))
      .map((entry) => ({ ...entry }));
  }

  private structure(id: BreakthroughStructureId): MutableStructureState {
    const structure = this.structures.get(id);
    if (!structure) throw new Error(`Missing breakthrough structure ${id}.`);
    return structure;
  }

  private issueMove(
    port: ActorBoundCommandPort,
    squadId: string,
    target: Readonly<Point>,
    source: string,
    evidence: Readonly<Record<string, unknown>> = {},
  ): void {
    port.issue(this.nextCommandId(source), { kind: 'MOVE', squadId, target: clonePoint(target) });
    this.record('ORDER_CHANGED', { order: 'MOVE', target: clonePoint(target), source, ...evidence }, squadId);
  }

  private issueAttack(port: ActorBoundCommandPort, squadId: string, targetSquadId: string, source: string): void {
    port.issue(this.nextCommandId(source), { kind: 'ATTACK', squadId, targetSquadId });
    this.record('ATTACK_STARTED', { sourceKind: 'SQUAD', targetSquadId, source }, squadId, undefined, undefined, targetSquadId);
  }

  private issueHold(port: ActorBoundCommandPort, squadId: string, source: string): void {
    port.issue(this.nextCommandId(source), { kind: 'HOLD', squadId });
    this.record('ORDER_CHANGED', { order: 'HOLD', source }, squadId);
  }

  private nearbyWalkable(anchor: Readonly<Point>, offset: Readonly<Point>, role: GameplayRole): Point {
    const candidate = { x: anchor.x + offset.x, y: anchor.y + offset.y };
    return isGroundPointWalkable(this.map.navigation, candidate, G1_ROLE_DEFINITIONS[role].radius)
      ? candidate
      : clonePoint(anchor);
  }

  private nextCommandId(source: string): string {
    this.commandSequence += 1;
    return `${this.matchId}:${source}:${this.commandSequence}`;
  }

  private deployResult(
    accepted: boolean,
    reason: BreakthroughDeployResult['reason'],
    commandId: string,
    squadId: string | null,
  ): Readonly<BreakthroughDeployResult> {
    if (!accepted) this.record('COMMAND_REJECTED', { reason, commandId, squadId });
    return Object.freeze({ accepted, reason, commandId, squadId });
  }

  private record(
    kind: BreakthroughEvent['kind'],
    details: Readonly<Record<string, unknown>>,
    squadId?: string,
    structureId?: BreakthroughStructureId,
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
      attackId,
      squadId,
      targetSquadId,
      structureId,
      details: structuredClone(details),
    }));
  }

  private secondsToTicks(seconds: number): number {
    return Math.round(seconds / BREAKTHROUGH_FIXED_STEP_SECONDS);
  }

  private ticksToSeconds(ticks: number): number {
    return Number((ticks * BREAKTHROUGH_FIXED_STEP_SECONDS).toFixed(2));
  }
}

export function shouldEndLocalPursuit(
  pursuitTicks: number,
  distanceFromOrigin: number,
  config: Readonly<BreakthroughB0Config> = NO328_BREAKTHROUGH_B0,
): boolean {
  return pursuitTicks >= config.pursuit.maxTicks
    || distanceFromOrigin >= config.pursuit.maxDistanceFromOrigin;
}

export function resolveBreakthroughResultReason(input: Readonly<{
  coreDestroyed: boolean;
  livingPlayerSquads: number;
  reserveSquads: number;
  timeExpired: boolean;
}>): BreakthroughResultReason | null {
  if (input.coreDestroyed) return 'CORE_DESTROYED';
  if (input.livingPlayerSquads === 0 && input.reserveSquads === 0) return 'FORCE_EXHAUSTED';
  if (input.timeExpired) return 'TIMEOUT';
  return null;
}

function createSquad(
  faction: 'BLUE' | 'RED',
  roster: Readonly<BreakthroughRosterEntry>,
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

function squadAnimationIntent(squad: Readonly<SquadState>): BreakthroughAnimationIntent {
  if (!squad.alive || squad.order === 'DEAD') return 'DEATH';
  if (squad.order === 'MOVING' || squad.order === 'RETREATING') return 'MOVE';
  if (squad.order === 'ATTACKING') return 'ATTACK';
  if (squad.order === 'HOLDING') return 'HOLD';
  return 'IDLE';
}

function closestPointOnSegment(point: Readonly<Point>, start: Readonly<Point>, end: Readonly<Point>): Point {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (dx === 0 && dy === 0) return clonePoint(start);
  const ratio = Math.max(0, Math.min(1,
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy)));
  return { x: start.x + ratio * dx, y: start.y + ratio * dy };
}

function pathDistance(start: Readonly<Point>, path: readonly Readonly<Point>[]): number {
  let total = 0;
  let cursor = start;
  for (const point of path) {
    total += pointDistance(cursor, point);
    cursor = point;
  }
  return total;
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

function cloneStructure(structure: Readonly<MutableStructureState>): BreakthroughStructureState {
  return { ...structure, position: clonePoint(structure.position) };
}

function emptyStationRejections(): {
  reserved: number;
  friendlyOccupied: number;
  unreachable: number;
  roleFallbackDeferred: number;
} {
  return { reserved: 0, friendlyOccupied: 0, unreachable: 0, roleFallbackDeferred: 0 };
}

function taskDiagnostics(
  task: MutableTaskState | undefined,
  candidateCount: number,
  rejections: Readonly<BreakthroughStationRejectionCounts>,
): void {
  if (!task) return;
  task.stationCandidateCount = candidateCount;
  task.stationRejections = { ...rejections };
}

function cloneTask(
  task: Readonly<MutableTaskState>,
  actualPosition: Readonly<Point>,
  currentTick: number,
): BreakthroughSquadTaskState {
  const activeWaitingTicks = task.waitingSinceTick === null ? 0 : currentTick - task.waitingSinceTick;
  return {
    squadId: task.squadId,
    strategicTarget: task.strategicTarget,
    temporaryTargetSquadId: task.temporaryTargetSquadId,
    pursuitOrigin: task.pursuitOrigin ? clonePoint(task.pursuitOrigin) : null,
    pursuitTicks: task.pursuitTicks,
    engagementState: task.engagementState,
    reacquireBlockedTargetSquadId: task.reacquireBlockedTargetSquadId,
    returnAnchor: task.returnAnchor ? clonePoint(task.returnAnchor) : null,
    failureReason: task.failureReason,
    stationId: task.stationId,
    station: task.station ? clonePoint(task.station) : null,
    stationFormationLayer: task.stationFormationLayer,
    actualPosition: clonePoint(actualPosition),
    stationCandidateCount: task.stationCandidateCount,
    stationRejections: { ...task.stationRejections },
    waitingSinceTick: task.waitingSinceTick,
    waitingDurationSeconds: (task.accumulatedWaitingTicks + activeWaitingTicks) * BREAKTHROUGH_FIXED_STEP_SECONDS,
    waitingPosition: task.waitingPosition ? clonePoint(task.waitingPosition) : null,
    lastProgressTick: task.lastProgressTick,
    lastProgressSeconds: task.lastProgressTick * BREAKTHROUGH_FIXED_STEP_SECONDS,
    lastReassignmentTrigger: task.lastReassignmentTrigger,
    structureHitCount: task.structureHitCount,
  };
}

function cloneDefenderTask(plan: Readonly<DefenderPlan>): BreakthroughDefenderTaskState {
  return {
    squadId: plan.squadId,
    assignment: plan.assignment,
    assignmentAnchor: clonePoint(plan.assignmentAnchor),
    assignmentStartedTick: plan.assignmentStartedTick,
    temporaryTargetSquadId: plan.temporaryTargetSquadId,
    pursuitOrigin: plan.pursuitOrigin ? clonePoint(plan.pursuitOrigin) : null,
    pursuitTicks: plan.pursuitTicks,
    engagementState: plan.engagementState,
    reacquireBlockedTargetSquadId: plan.reacquireBlockedTargetSquadId,
    returnAnchor: plan.returnAnchor ? clonePoint(plan.returnAnchor) : null,
  };
}

function phaseTimer(
  snapshot: Readonly<BreakthroughSnapshot>,
  config: Readonly<BreakthroughB0Config>,
): BreakthroughPresentationSnapshot['phaseTimer'] {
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

function cloneProjectile(projectile: Readonly<MutableProjectileState>): BreakthroughProjectileState {
  return { ...projectile };
}

function cloneEvent(event: Readonly<BreakthroughEvent>): BreakthroughEvent {
  return { ...event, details: event.details ? structuredClone(event.details) : undefined };
}

function action(
  accepted: boolean,
  reason: BreakthroughActionResult['reason'],
  acceptedSquadCount?: number,
): Readonly<BreakthroughActionResult> {
  return Object.freeze({ accepted, reason, acceptedSquadCount });
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
