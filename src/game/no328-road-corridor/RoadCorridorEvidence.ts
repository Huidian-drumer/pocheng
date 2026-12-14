import { ControlSimulation } from '../g1/ControlSimulation';
import type { GroundNavigationMap } from '../g1/groundNavigation';
import { isGroundPointWalkable, pointInPolygon } from '../g1/groundNavigation';
import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import type { ControlSimulationFixture } from '../g1/VillageControlFixture';
import type { GameplayRole, Point, SquadState } from '../g1/types';
import {
  checkPolylineAgainstRoadCorridorRoute,
  checkRoadCorridorRoute,
  createGroundNavigationHooks,
  pointInPolygonInclusive,
  validateRoadCorridorContract,
  type RoadCorridorContractV1,
  type RoadCorridorContractValidationResult,
  type RoadCorridorIssue,
  type RoadCorridorRoute,
  type RoadCorridorRouteCheckSummary,
  type RoadCorridorSegment,
} from './RoadCorridorContract';

const FIXED_STEP_SECONDS = 0.05;
const ROUTE_CHECK_ACTOR_ID = 'road-corridor-route-check';
const ROUTE_CHECK_SQUAD_ID = 'road-corridor-proof-squad';

export interface RoadCorridorCanonicalMapInput {
  contentHash: string;
  groundNavigation: GroundNavigationMap;
}

export interface RoadCorridorEvidenceIdentity {
  contractPath: string;
  contractFileHash: string;
  computedContractHash: string;
  canonicalMapPath: string;
  canonicalMapFileHash: string;
  sourceSceneResolvedPath: string;
  sourceSceneFileHash: string;
  protectedSceneResolvedPath: string;
  protectedSceneFileHash: string;
}

export interface RoadCorridorMovementWaypoint {
  sequence: number;
  segmentId: string;
  centerlinePointIndex: number;
  point: Point;
}

export interface RoadCorridorMovementCommandRecord {
  sequence: number;
  commandId: string;
  segmentId: string;
  target: Point;
  issuedTick: number;
  accepted: boolean;
  reasonCode: string;
  completedTick: number | null;
  reached: boolean;
}

export interface RoadCorridorMovementTracePoint {
  tick: number;
  elapsedSeconds: number;
  position: Point;
  order: string;
  activeWaypointSequence: number | null;
  activeSegmentId: string;
}

export interface RoadCorridorNodeVisit {
  nodeId: string;
  kind: string;
  firstVisitTick: number | null;
  visited: boolean;
}

export interface RoadCorridorBridgeVisit {
  segmentId: string;
  sourceHierarchyPath: string;
  entryNodeId: string;
  exitNodeId: string;
  entryTick: number | null;
  exitTick: number | null;
  enteredBeforeExit: boolean;
  samplesInsideDeck: number;
  samplesOutsideDeckWhileInsideBridgeCorridor: number;
}

export interface RoadCorridorMovementProof {
  routeId: string;
  routeStatus: RoadCorridorRoute['status'];
  executionStatus: 'COMPLETED' | 'FAILED' | 'SKIPPED_INVALID_ROUTE';
  role: GameplayRole;
  roleRadius: number;
  fixedStepSeconds: number;
  damageAndAiEnabled: false;
  fullMatchEnabled: false;
  waypointCount: number;
  commands: RoadCorridorMovementCommandRecord[];
  trace: RoadCorridorMovementTracePoint[];
  nodeVisits: RoadCorridorNodeVisit[];
  bridgeVisits: RoadCorridorBridgeVisit[];
  requiredNodeOrderPreserved: boolean;
  outsideCorridorSampleCount: number;
  navigationRejectedSampleCount: number;
  obstacleCenterIntersections: string[];
  waterCenterIntersections: string[];
  reachedGoalEndpoint: boolean;
  goalDistance: number | null;
  pass: boolean;
  failureReasons: string[];
}

export interface RoadCorridorEvidenceReport {
  taskName: 'NO328_ORIGINAL_ENVIRONMENT_RESTORE_AND_GAMEPLAY_BINDING';
  evidenceKind: 'ROAD_CORRIDOR_ROUTE_CHECK';
  generatedAtUtc: string;
  executionScope: {
    simulationAuthority: 'ControlSimulation';
    fixedStepMilliseconds: 50;
    oneSquadPerRoute: true;
    ai: false;
    damage: false;
    fullMatch: false;
    presentationTransformAnimationUsedAsProof: false;
  };
  identity: RoadCorridorEvidenceIdentity;
  contractValidation: RoadCorridorContractValidationResult;
  identityChecks: {
    canonicalMapContentHashMatchesContract: boolean;
    computedContractHashMatchesDeclared: boolean;
    sourceSceneHashMatchesContract: boolean;
    protectedSceneHashMatchesContract: boolean;
  };
  derivedNavigation: {
    originalObstacleCount: number;
    appendedStructureFootprintCount: number;
    derivedObstacleCount: number;
    appendedObstacleIds: string[];
  };
  routeChecks: RoadCorridorRouteCheckSummary[];
  movementProofs: RoadCorridorMovementProof[];
  summary: {
    routeCount: number;
    validRouteCount: number;
    invalidRouteCount: number;
    geometryAndNavigationPassCount: number;
    movementPassCount: number;
    allDeclaredValidRoutesPass: boolean;
  };
  limitations: string[];
}

export interface BuildRoadCorridorEvidenceOptions {
  role?: GameplayRole;
  maxTicksPerRoute?: number;
  generatedAtUtc?: string;
}

/** Adds measured building footprints without mutating the canonical map. */
export function createRoadCorridorDerivedNavigationMap(
  canonicalMap: GroundNavigationMap,
  contract: RoadCorridorContractV1,
): GroundNavigationMap {
  return {
    bounds: { ...canonicalMap.bounds },
    playableArea: canonicalMap.playableArea.map(clonePoint),
    gridSize: canonicalMap.gridSize,
    obstacles: [
      ...canonicalMap.obstacles.map((obstacle) => ({
        id: obstacle.id,
        points: obstacle.points.map(clonePoint),
      })),
      ...contract.structureFootprints.map((footprint) => ({
        id: structureFootprintObstacleId(footprint.id),
        points: footprint.polygon.map(clonePoint),
      })),
    ],
  };
}

/** Builds geometry checks and a 50 ms fixed-step authority trace for every declared-valid route. */
export function buildRoadCorridorEvidence(
  contract: RoadCorridorContractV1,
  canonicalMap: RoadCorridorCanonicalMapInput,
  identity: RoadCorridorEvidenceIdentity,
  options: BuildRoadCorridorEvidenceOptions = {},
): RoadCorridorEvidenceReport {
  const contractValidation = validateRoadCorridorContract(contract);
  const derivedMap = createRoadCorridorDerivedNavigationMap(canonicalMap.groundNavigation, contract);
  const geometryNavigationHooks = createGroundNavigationHooks(
    derivedMap,
    contract.navigationPolicy.groundClearance,
  );
  const routeChecks = contract.routes.map((route) => checkRoadCorridorRoute(contract, route.id, {
    sampleSpacing: contract.navigationPolicy.sampleSpacing,
    requiredNodeTolerance: contract.navigationPolicy.requiredNodeTolerance,
    navigationHooks: geometryNavigationHooks,
  }));
  const role = options.role ?? 'infantry';
  const movementProofs = contract.routes.map((route) => route.status === 'VALID'
    ? runRoadCorridorMovementProof(
      contract,
      derivedMap,
      route,
      role,
      options.maxTicksPerRoute ?? 40_000,
    )
    : skippedInvalidRouteProof(route, role));
  const validRoutes = contract.routes.filter((route) => route.status === 'VALID');
  const validRouteIds = new Set(validRoutes.map((route) => route.id));
  const relevantRouteChecks = routeChecks.filter((check) => validRouteIds.has(check.routeId));
  const relevantMovementProofs = movementProofs.filter((proof) => validRouteIds.has(proof.routeId));

  return {
    taskName: 'NO328_ORIGINAL_ENVIRONMENT_RESTORE_AND_GAMEPLAY_BINDING',
    evidenceKind: 'ROAD_CORRIDOR_ROUTE_CHECK',
    generatedAtUtc: options.generatedAtUtc ?? new Date().toISOString(),
    executionScope: {
      simulationAuthority: 'ControlSimulation',
      fixedStepMilliseconds: 50,
      oneSquadPerRoute: true,
      ai: false,
      damage: false,
      fullMatch: false,
      presentationTransformAnimationUsedAsProof: false,
    },
    identity,
    contractValidation,
    identityChecks: {
      canonicalMapContentHashMatchesContract: hashesEqual(canonicalMap.contentHash, contract.canonicalMapHash),
      computedContractHashMatchesDeclared: hashesEqual(identity.computedContractHash, contract.contractHash),
      sourceSceneHashMatchesContract: hashesEqual(identity.sourceSceneFileHash, contract.sourceSceneHash),
      protectedSceneHashMatchesContract: hashesEqual(
        identity.protectedSceneFileHash,
        contract.protectedSceneHash,
      ),
    },
    derivedNavigation: {
      originalObstacleCount: canonicalMap.groundNavigation.obstacles.length,
      appendedStructureFootprintCount: contract.structureFootprints.length,
      derivedObstacleCount: derivedMap.obstacles.length,
      appendedObstacleIds: contract.structureFootprints.map((footprint) =>
        structureFootprintObstacleId(footprint.id)),
    },
    routeChecks,
    movementProofs,
    summary: {
      routeCount: contract.routes.length,
      validRouteCount: validRoutes.length,
      invalidRouteCount: contract.routes.length - validRoutes.length,
      geometryAndNavigationPassCount: relevantRouteChecks.filter((check) => check.pass).length,
      movementPassCount: relevantMovementProofs.filter((proof) => proof.pass).length,
      allDeclaredValidRoutesPass: validRoutes.length > 0
        && relevantRouteChecks.every((check) => check.pass)
        && relevantMovementProofs.every((proof) => proof.pass),
    },
    limitations: [
      'This is an isolated route-check fixture, not a full match and not proof of complete Gameplay binding.',
      'One infantry squad is moved by real ControlSimulation MOVE commands at a fixed 50 ms step.',
      'AI, damage, objectives, tower logic, and presentation-side Transform animation are not used.',
      'A route marked INVALID is reported but is not driven as a movement proof.',
    ],
  };
}

export function runRoadCorridorMovementProof(
  contract: RoadCorridorContractV1,
  derivedMap: GroundNavigationMap,
  route: RoadCorridorRoute,
  role: GameplayRole = 'infantry',
  maxTicks = 40_000,
): RoadCorridorMovementProof {
  const roleDefinition = G1_ROLE_DEFINITIONS[role];
  const waypointPlan = buildMovementWaypointPlan(contract, route);
  const startNode = findRouteStartNode(contract, route);
  const goalEndpoint = contract.endpoints.find((endpoint) => endpoint.id === route.goalEndpointId);
  const initialPosition = startNode?.point
    ?? contract.endpoints.find((endpoint) => endpoint.id === route.startEndpointId)?.point;
  const failureReasons: string[] = [];
  if (!initialPosition) failureReasons.push('START_POSITION_MISSING');
  if (!goalEndpoint) failureReasons.push('GOAL_ENDPOINT_MISSING');

  if (!initialPosition || !goalEndpoint) {
    return failedUninitializedProof(route, role, roleDefinition.radius, waypointPlan.length, failureReasons);
  }

  const fixture = createRouteCheckFixture(derivedMap, role, initialPosition);
  const simulation = new ControlSimulation(fixture);
  const commandPort = simulation.createCommandPort(ROUTE_CHECK_ACTOR_ID);
  const trace: RoadCorridorMovementTracePoint[] = [tracePoint(simulation, null, '')];
  const commands: RoadCorridorMovementCommandRecord[] = [];
  let stopped = false;

  for (const waypoint of waypointPlan) {
    if (stopped) break;
    const current = getProofSquad(simulation);
    if (pointDistance(current.position, waypoint.point) <= 0.05) continue;
    const commandId = `road-check:${route.id}:${waypoint.sequence}`;
    const issuedTick = simulation.getSnapshot().tick;
    commandPort.issue(commandId, {
      kind: 'MOVE',
      squadId: ROUTE_CHECK_SQUAD_ID,
      target: clonePoint(waypoint.point),
    });
    simulation.step(FIXED_STEP_SECONDS);
    trace.push(tracePoint(simulation, waypoint.sequence, waypoint.segmentId));
    const result = simulation.drainCommandResults().find((entry) => entry.commandId === commandId);
    const commandRecord: RoadCorridorMovementCommandRecord = {
      sequence: waypoint.sequence,
      commandId,
      segmentId: waypoint.segmentId,
      target: clonePoint(waypoint.point),
      issuedTick,
      accepted: result?.accepted ?? false,
      reasonCode: result?.reasonCode ?? 'NO_COMMAND_RESULT',
      completedTick: null,
      reached: false,
    };
    commands.push(commandRecord);
    if (!result?.accepted) {
      failureReasons.push(`MOVE_REJECTED:${waypoint.sequence}:${commandRecord.reasonCode}`);
      stopped = true;
      continue;
    }

    while (simulation.getSnapshot().tick < maxTicks) {
      const squad = getProofSquad(simulation);
      if (squad.order === 'IDLE') {
        commandRecord.completedTick = simulation.getSnapshot().tick;
        commandRecord.reached = pointDistance(squad.position, waypoint.point) <= 0.8;
        if (!commandRecord.reached) {
          failureReasons.push(`WAYPOINT_NOT_REACHED:${waypoint.sequence}`);
          stopped = true;
        }
        break;
      }
      simulation.step(FIXED_STEP_SECONDS);
      trace.push(tracePoint(simulation, waypoint.sequence, waypoint.segmentId));
    }
    if (simulation.getSnapshot().tick >= maxTicks) {
      failureReasons.push(`TICK_LIMIT_REACHED:${maxTicks}`);
      stopped = true;
    }
  }

  const finalSquad = getProofSquad(simulation);
  const goalDistance = pointDistance(finalSquad.position, goalEndpoint.point);
  const reachedGoalEndpoint = goalDistance <= contract.navigationPolicy.requiredNodeTolerance;
  if (!reachedGoalEndpoint) failureReasons.push('CORE_APPROACH_NOT_REACHED');

  const pathPoints = trace.map((entry) => entry.position);
  const pathCheck = checkPolylineAgainstRoadCorridorRoute(contract, route.id, pathPoints, {
    sampleSpacing: contract.navigationPolicy.sampleSpacing,
    requiredNodeTolerance: contract.navigationPolicy.requiredNodeTolerance,
    navigationHooks: createGroundNavigationHooks(derivedMap, roleDefinition.radius),
  });
  if (!pathCheck.requiredNodeOrder.preserved) failureReasons.push('REQUIRED_NODE_ORDER_NOT_PRESERVED');
  if (pathCheck.outsideCorridorSampleCount > 0) failureReasons.push('TRAJECTORY_LEFT_CORRIDOR');
  if (pathCheck.navigationRejectedSampleCount > 0) failureReasons.push('TRAJECTORY_INTERSECTS_BLOCKED_CLEARANCE');

  const obstacleCenterIntersections = obstaclesContainingAnyPoint(derivedMap, pathPoints);
  const waterCenterIntersections = obstacleCenterIntersections.filter((id) => id.startsWith('river-'));
  if (obstacleCenterIntersections.length > 0) failureReasons.push('TRAJECTORY_CENTER_INTERSECTS_OBSTACLE');
  if (waterCenterIntersections.length > 0) failureReasons.push('TRAJECTORY_CENTER_INTERSECTS_WATER');

  const uniqueFailureReasons = [...new Set(failureReasons)];
  return {
    routeId: route.id,
    routeStatus: route.status,
    executionStatus: uniqueFailureReasons.length === 0 ? 'COMPLETED' : 'FAILED',
    role,
    roleRadius: roleDefinition.radius,
    fixedStepSeconds: FIXED_STEP_SECONDS,
    damageAndAiEnabled: false,
    fullMatchEnabled: false,
    waypointCount: waypointPlan.length,
    commands,
    trace,
    nodeVisits: buildNodeVisits(contract, route, trace),
    bridgeVisits: buildBridgeVisits(contract, route, trace),
    requiredNodeOrderPreserved: pathCheck.requiredNodeOrder.preserved,
    outsideCorridorSampleCount: pathCheck.outsideCorridorSampleCount,
    navigationRejectedSampleCount: pathCheck.navigationRejectedSampleCount,
    obstacleCenterIntersections,
    waterCenterIntersections,
    reachedGoalEndpoint,
    goalDistance,
    pass: uniqueFailureReasons.length === 0,
    failureReasons: uniqueFailureReasons,
  };
}

export function buildMovementWaypointPlan(
  contract: RoadCorridorContractV1,
  route: RoadCorridorRoute,
): RoadCorridorMovementWaypoint[] {
  const segmentById = new Map(contract.segments.map((segment) => [segment.id, segment]));
  const plan: RoadCorridorMovementWaypoint[] = [];
  for (const segmentId of route.orderedSegmentIds) {
    const segment = segmentById.get(segmentId);
    if (!segment) continue;
    segment.centerlinePoints.forEach((point, pointIndex) => {
      const previous = plan.at(-1);
      if (previous && pointDistance(previous.point, point) <= 0.001) return;
      plan.push({
        sequence: plan.length,
        segmentId,
        centerlinePointIndex: pointIndex,
        point: clonePoint(point),
      });
    });
  }
  return plan;
}

function createRouteCheckFixture(
  map: GroundNavigationMap,
  role: GameplayRole,
  initialPosition: Point,
): ControlSimulationFixture {
  const definition = G1_ROLE_DEFINITIONS[role];
  const squad: SquadState = {
    squadId: ROUTE_CHECK_SQUAD_ID,
    memberIds: Array.from(
      { length: definition.maxMembers },
      (_, index) => `${ROUTE_CHECK_SQUAD_ID}-member-${index + 1}`,
    ),
    faction: 'BLUE',
    role,
    alive: true,
    hp: definition.maxHp,
    maxHp: definition.maxHp,
    position: clonePoint(initialPosition),
    order: 'IDLE',
    path: [],
    target: null,
    holdAnchor: null,
    rally: clonePoint(initialPosition),
    cooldown: 0,
  };
  return {
    id: 'NO328_ORIGINAL_ROAD_CORRIDOR_ROUTE_CHECK',
    label: 'NO328 ORIGINAL ROAD CORRIDOR ROUTE CHECK ONLY',
    fixedStepSeconds: FIXED_STEP_SECONDS,
    map,
    actors: [{ actorId: ROUTE_CHECK_ACTOR_ID, faction: 'BLUE' }],
    commandPointConfig: {
      BLUE: { initial: 0, max: 0 },
      RED: { initial: 0, max: 0 },
    },
    initialSquads: [squad],
  };
}

function tracePoint(
  simulation: ControlSimulation,
  activeWaypointSequence: number | null,
  activeSegmentId: string,
): RoadCorridorMovementTracePoint {
  const snapshot = simulation.getSnapshot();
  const squad = snapshot.squads.find((candidate) => candidate.squadId === ROUTE_CHECK_SQUAD_ID);
  if (!squad) throw new Error('Route-check squad disappeared from ControlSimulation.');
  return {
    tick: snapshot.tick,
    elapsedSeconds: round(snapshot.tick * snapshot.fixedStepSeconds, 4),
    position: clonePoint(squad.position),
    order: squad.order,
    activeWaypointSequence,
    activeSegmentId,
  };
}

function getProofSquad(simulation: ControlSimulation): Readonly<SquadState> {
  const squad = simulation.getSnapshot().squads.find((candidate) => candidate.squadId === ROUTE_CHECK_SQUAD_ID);
  if (!squad) throw new Error('Route-check squad is missing.');
  return squad;
}

function buildNodeVisits(
  contract: RoadCorridorContractV1,
  route: RoadCorridorRoute,
  trace: readonly RoadCorridorMovementTracePoint[],
): RoadCorridorNodeVisit[] {
  const nodeById = new Map(contract.nodes.map((node) => [node.id, node]));
  return route.requiredNodeIds.map((nodeId) => {
    const node = nodeById.get(nodeId);
    if (!node) return { nodeId, kind: 'MISSING', firstVisitTick: null, visited: false };
    const first = trace.find((entry) => pointDistance(entry.position, node.point)
      <= contract.navigationPolicy.requiredNodeTolerance);
    return {
      nodeId,
      kind: node.kind,
      firstVisitTick: first?.tick ?? null,
      visited: Boolean(first),
    };
  });
}

function buildBridgeVisits(
  contract: RoadCorridorContractV1,
  route: RoadCorridorRoute,
  trace: readonly RoadCorridorMovementTracePoint[],
): RoadCorridorBridgeVisit[] {
  const segmentById = new Map(contract.segments.map((segment) => [segment.id, segment]));
  const nodeById = new Map(contract.nodes.map((node) => [node.id, node]));
  return route.orderedSegmentIds
    .map((id) => segmentById.get(id))
    .filter((segment): segment is RoadCorridorSegment => segment?.kind === 'BRIDGE')
    .map((segment) => {
      const fromNode = nodeById.get(segment.fromNodeId);
      const toNode = nodeById.get(segment.toNodeId);
      const entry = fromNode
        ? trace.find((point) => pointDistance(point.position, fromNode.point)
          <= contract.navigationPolicy.requiredNodeTolerance)
        : undefined;
      const exit = toNode
        ? trace.find((point) => pointDistance(point.position, toNode.point)
          <= contract.navigationPolicy.requiredNodeTolerance)
        : undefined;
      const pointsInsideBridgeCorridor = trace.filter((point) =>
        pointInPolygonInclusive(point.position, segment.corridorPolygon));
      return {
        segmentId: segment.id,
        sourceHierarchyPath: segment.sourceHierarchyPath,
        entryNodeId: segment.fromNodeId,
        exitNodeId: segment.toNodeId,
        entryTick: entry?.tick ?? null,
        exitTick: exit?.tick ?? null,
        enteredBeforeExit: Boolean(entry && exit && entry.tick <= exit.tick),
        samplesInsideDeck: pointsInsideBridgeCorridor.filter((point) =>
          pointInPolygonInclusive(point.position, segment.deckPolygon)).length,
        samplesOutsideDeckWhileInsideBridgeCorridor: pointsInsideBridgeCorridor.filter((point) =>
          !pointInPolygonInclusive(point.position, segment.deckPolygon)).length,
      };
    });
}

function obstaclesContainingAnyPoint(
  map: GroundNavigationMap,
  points: readonly Point[],
): string[] {
  return map.obstacles
    .filter((obstacle) => points.some((point) => pointInPolygon(point, obstacle.points)))
    .map((obstacle) => obstacle.id);
}

function findRouteStartNode(
  contract: RoadCorridorContractV1,
  route: RoadCorridorRoute,
) {
  const firstSegmentId = route.orderedSegmentIds[0];
  const firstSegment = contract.segments.find((segment) => segment.id === firstSegmentId);
  return firstSegment
    ? contract.nodes.find((node) => node.id === firstSegment.fromNodeId)
    : undefined;
}

function skippedInvalidRouteProof(
  route: RoadCorridorRoute,
  role: GameplayRole,
): RoadCorridorMovementProof {
  return {
    routeId: route.id,
    routeStatus: route.status,
    executionStatus: 'SKIPPED_INVALID_ROUTE',
    role,
    roleRadius: G1_ROLE_DEFINITIONS[role].radius,
    fixedStepSeconds: FIXED_STEP_SECONDS,
    damageAndAiEnabled: false,
    fullMatchEnabled: false,
    waypointCount: 0,
    commands: [],
    trace: [],
    nodeVisits: [],
    bridgeVisits: [],
    requiredNodeOrderPreserved: false,
    outsideCorridorSampleCount: 0,
    navigationRejectedSampleCount: 0,
    obstacleCenterIntersections: [],
    waterCenterIntersections: [],
    reachedGoalEndpoint: false,
    goalDistance: null,
    pass: false,
    failureReasons: [`ROUTE_DECLARED_INVALID:${route.invalidReason}`],
  };
}

function failedUninitializedProof(
  route: RoadCorridorRoute,
  role: GameplayRole,
  roleRadius: number,
  waypointCount: number,
  failureReasons: string[],
): RoadCorridorMovementProof {
  return {
    routeId: route.id,
    routeStatus: route.status,
    executionStatus: 'FAILED',
    role,
    roleRadius,
    fixedStepSeconds: FIXED_STEP_SECONDS,
    damageAndAiEnabled: false,
    fullMatchEnabled: false,
    waypointCount,
    commands: [],
    trace: [],
    nodeVisits: [],
    bridgeVisits: [],
    requiredNodeOrderPreserved: false,
    outsideCorridorSampleCount: 0,
    navigationRejectedSampleCount: 0,
    obstacleCenterIntersections: [],
    waterCenterIntersections: [],
    reachedGoalEndpoint: false,
    goalDistance: null,
    pass: false,
    failureReasons,
  };
}

function structureFootprintObstacleId(id: string): string {
  return `road-contract-structure:${id}`;
}

function clonePoint(point: Point): Point {
  return { x: point.x, y: point.y };
}

function pointDistance(left: Point, right: Point): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function hashesEqual(left: string, right: string): boolean {
  const normalize = (value: string): string => value.toLowerCase().replace(/^sha256:/, '');
  return normalize(left) === normalize(right);
}

/** Kept exported so the CLI can surface schema/geometry errors in a JSON failure report. */
export function summarizeContractIssues(issues: readonly RoadCorridorIssue[]): Record<string, number> {
  return issues.reduce<Record<string, number>>((summary, entry) => {
    summary[entry.code] = (summary[entry.code] ?? 0) + 1;
    return summary;
  }, {});
}

/** Sanity helper used by evidence assembly and tests. */
export function isRouteCheckStartWalkable(
  map: GroundNavigationMap,
  point: Point,
  role: GameplayRole = 'infantry',
): boolean {
  return isGroundPointWalkable(map, point, G1_ROLE_DEFINITIONS[role].radius);
}
