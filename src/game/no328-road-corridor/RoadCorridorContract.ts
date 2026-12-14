import {
  isGroundPointWalkable,
  type GroundNavigationMap,
} from '../g1/groundNavigation';
import type { Point } from '../g1/types';

export type RoadCorridorRouteStatus = 'VALID' | 'INVALID';

export type RoadCorridorSegmentKind =
  | 'BASE_EXIT_CONNECTOR'
  | 'ROAD'
  | 'ROAD_JUNCTION'
  | 'BRIDGE'
  | 'DEFENDER_ENTRY_CONNECTOR'
  | 'CORE_FORECOURT_APPROACH';

export type RoadCorridorNodeKind =
  | 'BASE_EXIT'
  | 'ROAD_JOIN'
  | 'ROAD_TURN'
  | 'ROAD_JUNCTION'
  | 'BRIDGE_ENTRY'
  | 'BRIDGE_EXIT'
  | 'DEFENDER_ENTRY'
  | 'CORE_APPROACH';

export interface WorldPoint3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Mirrors the existing NO328 gameplay/world mapping while remaining friendly to
 * Unity JsonUtility (plain fields only, no dictionaries or tagged unions).
 */
export interface RoadCorridorCoordinateMapping {
  gameplayOrigin: Point;
  worldOrigin: WorldPoint3;
  gameXWorldAxis: WorldPoint3;
  gameYWorldAxis: WorldPoint3;
  worldUnitsPerGameplayUnit: number;
  north: string;
}

export interface RoadCorridorNavigationPolicy {
  sampleSpacing: number;
  groundClearance: number;
  requiredNodeTolerance: number;
  shortcutPolicy: 'CORRIDOR_AND_NAVIGATION_VALIDATED_ONLY';
  offCorridorPolicy: 'REJECT';
  bridgeCrossingPolicy: 'DECK_POLYGON_REQUIRED';
  postCombatPolicy: 'RETURN_TO_ASSIGNED_ROUTE';
}

export interface RoadCorridorMeasurementSource {
  scenePath: string;
  hierarchyPath: string;
  measurement: string;
  note: string;
}

export interface RoadCorridorStructureFootprint {
  id: string;
  kind: string;
  polygon: Point[];
  sourceHierarchyPath: string;
  sourceObjectName: string;
}

export interface RoadCorridorEndpoint {
  id: string;
  kind: 'ATTACKER_EXIT' | 'DEFENDER_CORE_APPROACH';
  point: Point;
  accessPolygon: Point[];
  relatedStructureId: string;
  mustBeOutsideRelatedFootprint: boolean;
  sourceHierarchyPath: string;
  sourceObjectName: string;
}

export interface RoadCorridorNode {
  id: string;
  routeId: string;
  point: Point;
  kind: RoadCorridorNodeKind;
  source: RoadCorridorMeasurementSource;
}

export interface RoadCorridorRoute {
  id: string;
  label: string;
  status: RoadCorridorRouteStatus;
  invalidReason: string;
  tacticalRole: string;
  startEndpointId: string;
  goalEndpointId: string;
  orderedSegmentIds: string[];
  requiredNodeIds: string[];
}

/**
 * corridorPolygon is the surveyed navigation authority for this segment.
 * deckPolygon is required for BRIDGE segments and must be [] otherwise.
 */
export interface RoadCorridorSegment {
  id: string;
  routeId: string;
  fromNodeId: string;
  toNodeId: string;
  kind: RoadCorridorSegmentKind;
  centerlinePoints: Point[];
  halfWidth: number;
  corridorPolygon: Point[];
  deckPolygon: Point[];
  sourceHierarchyPath: string;
  sourceObjectName: string;
}

/** JSON-serializable V1 contract. All collections are arrays for JsonUtility. */
export interface RoadCorridorContractV1 {
  schemaVersion: 1;
  contractId: string;
  contractVersion: string;
  contractHash: string;
  sourceScenePath: string;
  sourceSceneHash: string;
  protectedScenePath: string;
  protectedSceneHash: string;
  canonicalMapPath: string;
  canonicalMapHash: string;
  coordinateMapping: RoadCorridorCoordinateMapping;
  navigationPolicy: RoadCorridorNavigationPolicy;
  structureFootprints: RoadCorridorStructureFootprint[];
  endpoints: RoadCorridorEndpoint[];
  nodes: RoadCorridorNode[];
  routes: RoadCorridorRoute[];
  segments: RoadCorridorSegment[];
}

export type RoadCorridorIssueSeverity = 'ERROR' | 'WARNING';

export type RoadCorridorIssueCode =
  | 'INVALID_CONTRACT_SHAPE'
  | 'DUPLICATE_ID'
  | 'UNKNOWN_REFERENCE'
  | 'INVALID_POLYGON'
  | 'INVALID_NUMBER'
  | 'INVALID_ROUTE_STATUS'
  | 'ROUTE_SEGMENT_CHAIN_BROKEN'
  | 'REQUIRED_NODE_ORDER_INVALID'
  | 'ENDPOINT_OUTSIDE_ACCESS_AREA'
  | 'ENDPOINT_INSIDE_STRUCTURE'
  | 'SEGMENT_ENDPOINT_MISMATCH'
  | 'SEGMENT_OUTSIDE_CORRIDOR'
  | 'SEGMENT_NAVIGATION_BLOCKED'
  | 'BRIDGE_DECK_MISSING'
  | 'BRIDGE_DECK_VIOLATION'
  | 'PATH_REQUIRED_NODE_MISSING'
  | 'PATH_REQUIRED_NODE_ORDER'
  | 'PATH_OUTSIDE_ROUTE_CORRIDOR'
  | 'PATH_NAVIGATION_BLOCKED';

export interface RoadCorridorIssue {
  severity: RoadCorridorIssueSeverity;
  code: RoadCorridorIssueCode;
  message: string;
  routeId?: string;
  segmentId?: string;
  nodeId?: string;
  sampleIndex?: number;
  point?: Point;
}

export interface RoadCorridorContractValidationResult {
  valid: boolean;
  issues: RoadCorridorIssue[];
}

export interface RoadCorridorNavigationHooks {
  isPointWalkable: (
    point: Point,
    context: { routeId: string; segmentId: string; segmentKind: RoadCorridorSegmentKind },
  ) => boolean;
}

export interface RoadCorridorCheckOptions {
  sampleSpacing?: number;
  requiredNodeTolerance?: number;
  navigationHooks?: RoadCorridorNavigationHooks;
}

export interface RoadCorridorSegmentCheckResult {
  segmentId: string;
  pass: boolean;
  sampleCount: number;
  outsideCorridorSampleCount: number;
  bridgeDeckRejectedSampleCount: number;
  navigationRejectedSampleCount: number;
  issues: RoadCorridorIssue[];
}

export interface RoadCorridorRequiredNodeCheckResult {
  preserved: boolean;
  matchedNodeIds: string[];
  missingNodeIds: string[];
  outOfOrderNodeIds: string[];
  issues: RoadCorridorIssue[];
}

export interface RoadCorridorRouteCheckSummary {
  routeId: string;
  declaredStatus: RoadCorridorRouteStatus;
  pass: boolean;
  declaredStatusMatchesCheck: boolean;
  requiredNodeOrderPreserved: boolean;
  sampleCount: number;
  outsideCorridorSampleCount: number;
  bridgeDeckRejectedSampleCount: number;
  navigationRejectedSampleCount: number;
  segmentResults: RoadCorridorSegmentCheckResult[];
  issues: RoadCorridorIssue[];
}

export interface RoadCorridorPathCheckSummary {
  routeId: string;
  pass: boolean;
  requiredNodeOrder: RoadCorridorRequiredNodeCheckResult;
  sampleCount: number;
  outsideCorridorSampleCount: number;
  navigationRejectedSampleCount: number;
  issues: RoadCorridorIssue[];
}

export class RoadCorridorContractError extends Error {
  readonly issues: readonly RoadCorridorIssue[];

  constructor(issues: readonly RoadCorridorIssue[]) {
    super(`Invalid road-corridor contract (${issues.length} issue${issues.length === 1 ? '' : 's'})`);
    this.name = 'RoadCorridorContractError';
    this.issues = issues;
  }
}

/** Parse JSON (or accept a parsed value), validate it, and return the typed contract. */
export function loadRoadCorridorContract(input: string | unknown): RoadCorridorContractV1 {
  let parsed: unknown;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input) as unknown;
    } catch (error) {
      throw new RoadCorridorContractError([issue(
        'INVALID_CONTRACT_SHAPE',
        `Contract is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      )]);
    }
  } else {
    parsed = input;
  }

  const result = validateRoadCorridorContract(parsed);
  if (!result.valid) throw new RoadCorridorContractError(result.issues);
  return parsed as RoadCorridorContractV1;
}

/** Structural and reference validation. Geometry/navigation pass/fail is reported separately. */
export function validateRoadCorridorContract(input: unknown): RoadCorridorContractValidationResult {
  const issues: RoadCorridorIssue[] = [];
  if (!isRecord(input)) {
    return { valid: false, issues: [issue('INVALID_CONTRACT_SHAPE', 'Contract root must be an object.')] };
  }

  requireLiteral(input.schemaVersion, 1, 'schemaVersion', issues);
  for (const field of [
    'contractId',
    'contractVersion',
    'contractHash',
    'sourceScenePath',
    'sourceSceneHash',
    'protectedScenePath',
    'protectedSceneHash',
    'canonicalMapPath',
    'canonicalMapHash',
  ] as const) requireString(input[field], field, issues);

  validateCoordinateMapping(input.coordinateMapping, issues);
  validateNavigationPolicy(input.navigationPolicy, issues);

  const footprints = requireArray(input.structureFootprints, 'structureFootprints', issues);
  const endpoints = requireArray(input.endpoints, 'endpoints', issues);
  const nodes = requireArray(input.nodes, 'nodes', issues);
  const routes = requireArray(input.routes, 'routes', issues);
  const segments = requireArray(input.segments, 'segments', issues);

  footprints.forEach((value, index) => validateFootprint(value, index, issues));
  endpoints.forEach((value, index) => validateEndpoint(value, index, issues));
  nodes.forEach((value, index) => validateNode(value, index, issues));
  routes.forEach((value, index) => validateRoute(value, index, issues));
  segments.forEach((value, index) => validateSegment(value, index, issues));

  if (issues.some((entry) => entry.code === 'INVALID_CONTRACT_SHAPE'
    || entry.code === 'INVALID_NUMBER'
    || entry.code === 'INVALID_POLYGON')) {
    return { valid: false, issues };
  }

  const typedFootprints = footprints as unknown as RoadCorridorStructureFootprint[];
  const typedEndpoints = endpoints as unknown as RoadCorridorEndpoint[];
  const typedNodes = nodes as unknown as RoadCorridorNode[];
  const typedRoutes = routes as unknown as RoadCorridorRoute[];
  const typedSegments = segments as unknown as RoadCorridorSegment[];

  validateUniqueIds('structure footprint', typedFootprints, issues);
  validateUniqueIds('endpoint', typedEndpoints, issues);
  validateUniqueIds('node', typedNodes, issues);
  validateUniqueIds('route', typedRoutes, issues);
  validateUniqueIds('segment', typedSegments, issues);

  const footprintById = new Map(typedFootprints.map((value) => [value.id, value]));
  const endpointById = new Map(typedEndpoints.map((value) => [value.id, value]));
  const nodeById = new Map(typedNodes.map((value) => [value.id, value]));
  const segmentById = new Map(typedSegments.map((value) => [value.id, value]));

  for (const endpoint of typedEndpoints) {
    if (!pointInPolygonInclusive(endpoint.point, endpoint.accessPolygon)) {
      issues.push(issue(
        'ENDPOINT_OUTSIDE_ACCESS_AREA',
        `Endpoint ${endpoint.id} is outside its accessPolygon.`,
        { point: endpoint.point },
      ));
    }
    if (!endpoint.relatedStructureId) continue;
    const footprint = footprintById.get(endpoint.relatedStructureId);
    if (!footprint) {
      issues.push(issue(
        'UNKNOWN_REFERENCE',
        `Endpoint ${endpoint.id} references unknown structure ${endpoint.relatedStructureId}.`,
      ));
      continue;
    }
    if (endpoint.mustBeOutsideRelatedFootprint
      && pointInPolygonInclusive(endpoint.point, footprint.polygon)) {
      issues.push(issue(
        'ENDPOINT_INSIDE_STRUCTURE',
        `Endpoint ${endpoint.id} must be outside structure ${footprint.id}.`,
        { point: endpoint.point },
      ));
    }
  }

  for (const route of typedRoutes) {
    if (!endpointById.has(route.startEndpointId)) {
      issues.push(issue('UNKNOWN_REFERENCE',
        `Route ${route.id} references unknown start endpoint ${route.startEndpointId}.`,
        { routeId: route.id }));
    }
    if (!endpointById.has(route.goalEndpointId)) {
      issues.push(issue('UNKNOWN_REFERENCE',
        `Route ${route.id} references unknown goal endpoint ${route.goalEndpointId}.`,
        { routeId: route.id }));
    }
    if (route.status === 'INVALID' && route.invalidReason.trim().length === 0) {
      issues.push(issue('INVALID_ROUTE_STATUS',
        `Route ${route.id} is INVALID but invalidReason is empty.`,
        { routeId: route.id }));
    }

    const orderedSegments: RoadCorridorSegment[] = [];
    for (const segmentId of route.orderedSegmentIds) {
      const segment = segmentById.get(segmentId);
      if (!segment) {
        issues.push(issue('UNKNOWN_REFERENCE',
          `Route ${route.id} references unknown segment ${segmentId}.`,
          { routeId: route.id, segmentId }));
        continue;
      }
      if (segment.routeId !== route.id) {
        issues.push(issue('UNKNOWN_REFERENCE',
          `Segment ${segment.id} belongs to route ${segment.routeId}, not ${route.id}.`,
          { routeId: route.id, segmentId: segment.id }));
      }
      orderedSegments.push(segment);
    }

    const chain = buildRouteNodeChain(route.id, orderedSegments, issues);
    for (const nodeId of chain) {
      const node = nodeById.get(nodeId);
      if (!node) {
        issues.push(issue('UNKNOWN_REFERENCE',
          `Route ${route.id} segment chain references unknown node ${nodeId}.`,
          { routeId: route.id, nodeId }));
      } else if (node.routeId !== route.id) {
        issues.push(issue('UNKNOWN_REFERENCE',
          `Node ${node.id} belongs to route ${node.routeId}, not ${route.id}.`,
          { routeId: route.id, nodeId: node.id }));
      }
    }

    validateRequiredIdsAreOrdered(route, chain, nodeById, issues);
    validateRouteEndpoints(route, chain, nodeById, endpointById, issues);
  }

  for (const segment of typedSegments) {
    const fromNode = nodeById.get(segment.fromNodeId);
    const toNode = nodeById.get(segment.toNodeId);
    if (!fromNode) {
      issues.push(issue('UNKNOWN_REFERENCE',
        `Segment ${segment.id} references unknown fromNode ${segment.fromNodeId}.`,
        { routeId: segment.routeId, segmentId: segment.id, nodeId: segment.fromNodeId }));
    }
    if (!toNode) {
      issues.push(issue('UNKNOWN_REFERENCE',
        `Segment ${segment.id} references unknown toNode ${segment.toNodeId}.`,
        { routeId: segment.routeId, segmentId: segment.id, nodeId: segment.toNodeId }));
    }
    if (fromNode && segment.centerlinePoints.length > 0
      && pointDistance(segment.centerlinePoints[0], fromNode.point) > 0.001) {
      issues.push(issue('SEGMENT_ENDPOINT_MISMATCH',
        `Segment ${segment.id} centerline does not start at node ${fromNode.id}.`,
        { routeId: segment.routeId, segmentId: segment.id, nodeId: fromNode.id }));
    }
    if (toNode && segment.centerlinePoints.length > 0
      && pointDistance(segment.centerlinePoints[segment.centerlinePoints.length - 1], toNode.point) > 0.001) {
      issues.push(issue('SEGMENT_ENDPOINT_MISMATCH',
        `Segment ${segment.id} centerline does not end at node ${toNode.id}.`,
        { routeId: segment.routeId, segmentId: segment.id, nodeId: toNode.id }));
    }
    if (segment.kind === 'BRIDGE' && segment.deckPolygon.length < 3) {
      issues.push(issue('BRIDGE_DECK_MISSING',
        `Bridge segment ${segment.id} requires a deckPolygon.`,
        { routeId: segment.routeId, segmentId: segment.id }));
    }
    if (segment.kind !== 'BRIDGE' && segment.deckPolygon.length !== 0) {
      issues.push(issue('INVALID_CONTRACT_SHAPE',
        `Non-bridge segment ${segment.id} must use an empty deckPolygon array.`,
        { routeId: segment.routeId, segmentId: segment.id }));
    }
  }

  return { valid: issues.every((entry) => entry.severity !== 'ERROR'), issues };
}

/** Samples the authored centerline and rejects any off-corridor or off-deck point. */
export function validateSegmentSamplesRemainInCorridor(
  segment: RoadCorridorSegment,
  options: RoadCorridorCheckOptions = {},
): RoadCorridorSegmentCheckResult {
  const sampleSpacing = positiveOr(options.sampleSpacing, Math.max(0.1, segment.halfWidth / 4));
  const samples = samplePolyline(segment.centerlinePoints, sampleSpacing);
  const issues: RoadCorridorIssue[] = [];
  let outsideCorridorSampleCount = 0;
  let bridgeDeckRejectedSampleCount = 0;
  let navigationRejectedSampleCount = 0;

  samples.forEach((point, sampleIndex) => {
    if (!pointInPolygonInclusive(point, segment.corridorPolygon)) {
      outsideCorridorSampleCount += 1;
      issues.push(issue('SEGMENT_OUTSIDE_CORRIDOR',
        `Segment ${segment.id} sample ${sampleIndex} leaves its surveyed corridor.`,
        { routeId: segment.routeId, segmentId: segment.id, sampleIndex, point }));
    }
    if (segment.kind === 'BRIDGE'
      && !pointInPolygonInclusive(point, segment.deckPolygon)) {
      bridgeDeckRejectedSampleCount += 1;
      issues.push(issue('BRIDGE_DECK_VIOLATION',
        `Bridge segment ${segment.id} sample ${sampleIndex} is outside the measured deck.`,
        { routeId: segment.routeId, segmentId: segment.id, sampleIndex, point }));
    }
    if (options.navigationHooks
      && !options.navigationHooks.isPointWalkable(point, {
        routeId: segment.routeId,
        segmentId: segment.id,
        segmentKind: segment.kind,
      })) {
      navigationRejectedSampleCount += 1;
      issues.push(issue('SEGMENT_NAVIGATION_BLOCKED',
        `Segment ${segment.id} sample ${sampleIndex} is rejected by navigation.`,
        { routeId: segment.routeId, segmentId: segment.id, sampleIndex, point }));
    }
  });

  return {
    segmentId: segment.id,
    pass: issues.length === 0,
    sampleCount: samples.length,
    outsideCorridorSampleCount,
    bridgeDeckRejectedSampleCount,
    navigationRejectedSampleCount,
    issues,
  };
}

/** Checks the contract-authored route without altering or smoothing its geometry. */
export function checkRoadCorridorRoute(
  contract: RoadCorridorContractV1,
  routeId: string,
  options: RoadCorridorCheckOptions = {},
): RoadCorridorRouteCheckSummary {
  const route = requireRoute(contract, routeId);
  const segmentById = new Map(contract.segments.map((value) => [value.id, value]));
  const nodeById = new Map(contract.nodes.map((value) => [value.id, value]));
  const segmentResults = route.orderedSegmentIds.map((segmentId) => {
    const segment = segmentById.get(segmentId);
    if (!segment) {
      return missingSegmentResult(route.id, segmentId);
    }
    return validateSegmentSamplesRemainInCorridor(segment, {
      sampleSpacing: positiveOr(options.sampleSpacing, contract.navigationPolicy.sampleSpacing),
      requiredNodeTolerance: options.requiredNodeTolerance,
      navigationHooks: options.navigationHooks,
    });
  });
  const orderedSegments = route.orderedSegmentIds
    .map((id) => segmentById.get(id))
    .filter((value): value is RoadCorridorSegment => Boolean(value));
  const chain = buildRouteNodeChain(route.id, orderedSegments, []);
  const requiredOrderPreserved = isSubsequence(route.requiredNodeIds, chain)
    && route.requiredNodeIds.every((id) => nodeById.has(id));
  const issues = segmentResults.flatMap((result) => result.issues);
  if (!requiredOrderPreserved) {
    issues.push(issue('REQUIRED_NODE_ORDER_INVALID',
      `Route ${route.id} required nodes are not preserved by its ordered segment chain.`,
      { routeId: route.id }));
  }
  const pass = requiredOrderPreserved && segmentResults.every((result) => result.pass);
  return {
    routeId,
    declaredStatus: route.status,
    pass,
    declaredStatusMatchesCheck: (route.status === 'VALID') === pass,
    requiredNodeOrderPreserved: requiredOrderPreserved,
    sampleCount: sum(segmentResults, (value) => value.sampleCount),
    outsideCorridorSampleCount: sum(segmentResults, (value) => value.outsideCorridorSampleCount),
    bridgeDeckRejectedSampleCount: sum(segmentResults, (value) => value.bridgeDeckRejectedSampleCount),
    navigationRejectedSampleCount: sum(segmentResults, (value) => value.navigationRejectedSampleCount),
    segmentResults,
    issues,
  };
}

/**
 * Verifies a Simulation-produced trajectory against the same route contract
 * used to render the review line. The path is never modified by this check.
 */
export function checkPolylineAgainstRoadCorridorRoute(
  contract: RoadCorridorContractV1,
  routeId: string,
  path: readonly Point[],
  options: RoadCorridorCheckOptions = {},
): RoadCorridorPathCheckSummary {
  const route = requireRoute(contract, routeId);
  const sampleSpacing = positiveOr(options.sampleSpacing, contract.navigationPolicy.sampleSpacing);
  const requiredNodeTolerance = positiveOr(
    options.requiredNodeTolerance,
    contract.navigationPolicy.requiredNodeTolerance,
  );
  const samples = samplePolyline(path, sampleSpacing);
  const segmentById = new Map(contract.segments.map((value) => [value.id, value]));
  const orderedSegments = route.orderedSegmentIds
    .map((id) => segmentById.get(id))
    .filter((value): value is RoadCorridorSegment => Boolean(value));
  const requiredNodeOrder = validateRequiredNodeOrder(
    contract,
    routeId,
    path,
    requiredNodeTolerance,
  );
  const issues = [...requiredNodeOrder.issues];
  let outsideCorridorSampleCount = 0;
  let navigationRejectedSampleCount = 0;

  samples.forEach((point, sampleIndex) => {
    const matchingSegment = orderedSegments.find((segment) =>
      pointInPolygonInclusive(point, segment.corridorPolygon)
      && (segment.kind !== 'BRIDGE' || pointInPolygonInclusive(point, segment.deckPolygon)));
    if (!matchingSegment) {
      outsideCorridorSampleCount += 1;
      issues.push(issue('PATH_OUTSIDE_ROUTE_CORRIDOR',
        `Path sample ${sampleIndex} is outside every allowed segment corridor.`,
        { routeId, sampleIndex, point }));
      return;
    }
    if (options.navigationHooks
      && !options.navigationHooks.isPointWalkable(point, {
        routeId,
        segmentId: matchingSegment.id,
        segmentKind: matchingSegment.kind,
      })) {
      navigationRejectedSampleCount += 1;
      issues.push(issue('PATH_NAVIGATION_BLOCKED',
        `Path sample ${sampleIndex} is rejected by navigation.`,
        { routeId, segmentId: matchingSegment.id, sampleIndex, point }));
    }
  });

  return {
    routeId,
    pass: requiredNodeOrder.preserved
      && outsideCorridorSampleCount === 0
      && navigationRejectedSampleCount === 0,
    requiredNodeOrder,
    sampleCount: samples.length,
    outsideCorridorSampleCount,
    navigationRejectedSampleCount,
    issues,
  };
}

/** Confirms that every required node is encountered in route order. */
export function validateRequiredNodeOrder(
  contract: RoadCorridorContractV1,
  routeId: string,
  path: readonly Point[],
  tolerance = contract.navigationPolicy.requiredNodeTolerance,
): RoadCorridorRequiredNodeCheckResult {
  const route = requireRoute(contract, routeId);
  const nodeById = new Map(contract.nodes.map((value) => [value.id, value]));
  const scanSpacing = Math.max(0.1, tolerance / 2);
  const samples = samplePolyline(path, scanSpacing);
  const matchedNodeIds: string[] = [];
  const missingNodeIds: string[] = [];
  const outOfOrderNodeIds: string[] = [];
  const issues: RoadCorridorIssue[] = [];
  let cursor = 0;

  for (const nodeId of route.requiredNodeIds) {
    const node = nodeById.get(nodeId);
    if (!node) {
      missingNodeIds.push(nodeId);
      issues.push(issue('PATH_REQUIRED_NODE_MISSING',
        `Required node ${nodeId} does not exist in the contract.`,
        { routeId, nodeId }));
      continue;
    }
    const laterIndex = findPointWithinTolerance(samples, node.point, tolerance, cursor);
    if (laterIndex >= 0) {
      matchedNodeIds.push(nodeId);
      cursor = laterIndex + 1;
      continue;
    }
    const anywhereIndex = findPointWithinTolerance(samples, node.point, tolerance, 0);
    if (anywhereIndex >= 0 && anywhereIndex < cursor) {
      outOfOrderNodeIds.push(nodeId);
      issues.push(issue('PATH_REQUIRED_NODE_ORDER',
        `Required node ${nodeId} is reached out of order.`,
        { routeId, nodeId }));
    } else {
      missingNodeIds.push(nodeId);
      issues.push(issue('PATH_REQUIRED_NODE_MISSING',
        `Path never reaches required node ${nodeId} within tolerance ${tolerance}.`,
        { routeId, nodeId }));
    }
  }

  return {
    preserved: missingNodeIds.length === 0 && outOfOrderNodeIds.length === 0,
    matchedNodeIds,
    missingNodeIds,
    outOfOrderNodeIds,
    issues,
  };
}

/** Adapter for checking against the canonical gameplay obstacle map. */
export function createGroundNavigationHooks(
  map: GroundNavigationMap,
  clearance = 0,
): RoadCorridorNavigationHooks {
  return {
    isPointWalkable: (point) => isGroundPointWalkable(map, point, clearance),
  };
}

/** Samples all polyline vertices and the spans between them at a bounded interval. */
export function samplePolyline(points: readonly Point[], spacing: number): Point[] {
  if (points.length === 0) return [];
  if (points.length === 1) return [{ ...points[0] }];
  const safeSpacing = positiveOr(spacing, 1);
  const samples: Point[] = [{ ...points[0] }];
  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    const distance = pointDistance(from, to);
    const steps = Math.max(1, Math.ceil(distance / safeSpacing));
    for (let step = 1; step <= steps; step += 1) {
      const ratio = step / steps;
      samples.push({
        x: from.x + (to.x - from.x) * ratio,
        y: from.y + (to.y - from.y) * ratio,
      });
    }
  }
  return samples;
}

/** Polygon test that treats surveyed corridor/deck boundaries as valid. */
export function pointInPolygonInclusive(point: Point, polygon: readonly Point[], epsilon = 1e-6): boolean {
  if (polygon.length < 3) return false;
  for (let index = 0; index < polygon.length; index += 1) {
    if (distanceToSegment(point, polygon[index], polygon[(index + 1) % polygon.length]) <= epsilon) return true;
  }
  let inside = false;
  for (let index = 0, previousIndex = polygon.length - 1;
    index < polygon.length;
    previousIndex = index, index += 1) {
    const current = polygon[index];
    const previous = polygon[previousIndex];
    const crosses = current.y > point.y !== previous.y > point.y;
    const intersectionX = ((previous.x - current.x) * (point.y - current.y))
      / (previous.y - current.y || Number.EPSILON) + current.x;
    if (crosses && point.x < intersectionX) inside = !inside;
  }
  return inside;
}

function validateCoordinateMapping(value: unknown, issues: RoadCorridorIssue[]): void {
  if (!isRecord(value)) {
    issues.push(issue('INVALID_CONTRACT_SHAPE', 'coordinateMapping must be an object.'));
    return;
  }
  validatePoint(value.gameplayOrigin, 'coordinateMapping.gameplayOrigin', issues);
  validateWorldPoint(value.worldOrigin, 'coordinateMapping.worldOrigin', issues);
  validateWorldPoint(value.gameXWorldAxis, 'coordinateMapping.gameXWorldAxis', issues);
  validateWorldPoint(value.gameYWorldAxis, 'coordinateMapping.gameYWorldAxis', issues);
  requirePositiveNumber(value.worldUnitsPerGameplayUnit,
    'coordinateMapping.worldUnitsPerGameplayUnit', issues);
  requireString(value.north, 'coordinateMapping.north', issues);
}

function validateNavigationPolicy(value: unknown, issues: RoadCorridorIssue[]): void {
  if (!isRecord(value)) {
    issues.push(issue('INVALID_CONTRACT_SHAPE', 'navigationPolicy must be an object.'));
    return;
  }
  requirePositiveNumber(value.sampleSpacing, 'navigationPolicy.sampleSpacing', issues);
  requireNonNegativeNumber(value.groundClearance, 'navigationPolicy.groundClearance', issues);
  requirePositiveNumber(value.requiredNodeTolerance, 'navigationPolicy.requiredNodeTolerance', issues);
  requireLiteral(value.shortcutPolicy, 'CORRIDOR_AND_NAVIGATION_VALIDATED_ONLY',
    'navigationPolicy.shortcutPolicy', issues);
  requireLiteral(value.offCorridorPolicy, 'REJECT', 'navigationPolicy.offCorridorPolicy', issues);
  requireLiteral(value.bridgeCrossingPolicy, 'DECK_POLYGON_REQUIRED',
    'navigationPolicy.bridgeCrossingPolicy', issues);
  requireLiteral(value.postCombatPolicy, 'RETURN_TO_ASSIGNED_ROUTE',
    'navigationPolicy.postCombatPolicy', issues);
}

function validateFootprint(value: unknown, index: number, issues: RoadCorridorIssue[]): void {
  if (!isRecord(value)) {
    issues.push(issue('INVALID_CONTRACT_SHAPE', `structureFootprints[${index}] must be an object.`));
    return;
  }
  requireString(value.id, `structureFootprints[${index}].id`, issues);
  requireString(value.kind, `structureFootprints[${index}].kind`, issues);
  validatePolygon(value.polygon, `structureFootprints[${index}].polygon`, issues);
  requireString(value.sourceHierarchyPath, `structureFootprints[${index}].sourceHierarchyPath`, issues);
  requireString(value.sourceObjectName, `structureFootprints[${index}].sourceObjectName`, issues);
}

function validateEndpoint(value: unknown, index: number, issues: RoadCorridorIssue[]): void {
  if (!isRecord(value)) {
    issues.push(issue('INVALID_CONTRACT_SHAPE', `endpoints[${index}] must be an object.`));
    return;
  }
  requireString(value.id, `endpoints[${index}].id`, issues);
  requireOneOf(value.kind, ['ATTACKER_EXIT', 'DEFENDER_CORE_APPROACH'],
    `endpoints[${index}].kind`, issues);
  validatePoint(value.point, `endpoints[${index}].point`, issues);
  validatePolygon(value.accessPolygon, `endpoints[${index}].accessPolygon`, issues);
  requireString(value.relatedStructureId, `endpoints[${index}].relatedStructureId`, issues);
  requireBoolean(value.mustBeOutsideRelatedFootprint,
    `endpoints[${index}].mustBeOutsideRelatedFootprint`, issues);
  requireString(value.sourceHierarchyPath, `endpoints[${index}].sourceHierarchyPath`, issues);
  requireString(value.sourceObjectName, `endpoints[${index}].sourceObjectName`, issues);
}

function validateNode(value: unknown, index: number, issues: RoadCorridorIssue[]): void {
  if (!isRecord(value)) {
    issues.push(issue('INVALID_CONTRACT_SHAPE', `nodes[${index}] must be an object.`));
    return;
  }
  requireString(value.id, `nodes[${index}].id`, issues);
  requireString(value.routeId, `nodes[${index}].routeId`, issues);
  validatePoint(value.point, `nodes[${index}].point`, issues);
  requireOneOf(value.kind, [
    'BASE_EXIT',
    'ROAD_JOIN',
    'ROAD_TURN',
    'ROAD_JUNCTION',
    'BRIDGE_ENTRY',
    'BRIDGE_EXIT',
    'DEFENDER_ENTRY',
    'CORE_APPROACH',
  ], `nodes[${index}].kind`, issues);
  if (!isRecord(value.source)) {
    issues.push(issue('INVALID_CONTRACT_SHAPE', `nodes[${index}].source must be an object.`));
    return;
  }
  requireString(value.source.scenePath, `nodes[${index}].source.scenePath`, issues);
  requireString(value.source.hierarchyPath, `nodes[${index}].source.hierarchyPath`, issues);
  requireString(value.source.measurement, `nodes[${index}].source.measurement`, issues);
  if (typeof value.source.note !== 'string') {
    issues.push(issue('INVALID_CONTRACT_SHAPE', `nodes[${index}].source.note must be a string.`));
  }
}

function validateRoute(value: unknown, index: number, issues: RoadCorridorIssue[]): void {
  if (!isRecord(value)) {
    issues.push(issue('INVALID_CONTRACT_SHAPE', `routes[${index}] must be an object.`));
    return;
  }
  requireString(value.id, `routes[${index}].id`, issues);
  requireString(value.label, `routes[${index}].label`, issues);
  requireOneOf(value.status, ['VALID', 'INVALID'], `routes[${index}].status`, issues);
  if (typeof value.invalidReason !== 'string') {
    issues.push(issue('INVALID_CONTRACT_SHAPE', `routes[${index}].invalidReason must be a string.`));
  }
  requireString(value.tacticalRole, `routes[${index}].tacticalRole`, issues);
  requireString(value.startEndpointId, `routes[${index}].startEndpointId`, issues);
  requireString(value.goalEndpointId, `routes[${index}].goalEndpointId`, issues);
  validateStringArray(value.orderedSegmentIds, `routes[${index}].orderedSegmentIds`, issues, false);
  validateStringArray(value.requiredNodeIds, `routes[${index}].requiredNodeIds`, issues, false);
}

function validateSegment(value: unknown, index: number, issues: RoadCorridorIssue[]): void {
  if (!isRecord(value)) {
    issues.push(issue('INVALID_CONTRACT_SHAPE', `segments[${index}] must be an object.`));
    return;
  }
  requireString(value.id, `segments[${index}].id`, issues);
  requireString(value.routeId, `segments[${index}].routeId`, issues);
  requireString(value.fromNodeId, `segments[${index}].fromNodeId`, issues);
  requireString(value.toNodeId, `segments[${index}].toNodeId`, issues);
  requireOneOf(value.kind, [
    'BASE_EXIT_CONNECTOR',
    'ROAD',
    'ROAD_JUNCTION',
    'BRIDGE',
    'DEFENDER_ENTRY_CONNECTOR',
    'CORE_FORECOURT_APPROACH',
  ], `segments[${index}].kind`, issues);
  validatePolyline(value.centerlinePoints, `segments[${index}].centerlinePoints`, issues);
  requirePositiveNumber(value.halfWidth, `segments[${index}].halfWidth`, issues);
  validatePolygon(value.corridorPolygon, `segments[${index}].corridorPolygon`, issues);
  validatePolygon(value.deckPolygon, `segments[${index}].deckPolygon`, issues, true);
  requireString(value.sourceHierarchyPath, `segments[${index}].sourceHierarchyPath`, issues);
  requireString(value.sourceObjectName, `segments[${index}].sourceObjectName`, issues);
}

function validateRequiredIdsAreOrdered(
  route: RoadCorridorRoute,
  chain: readonly string[],
  nodeById: ReadonlyMap<string, RoadCorridorNode>,
  issues: RoadCorridorIssue[],
): void {
  route.requiredNodeIds.forEach((nodeId) => {
    if (!nodeById.has(nodeId)) {
      issues.push(issue('UNKNOWN_REFERENCE',
        `Route ${route.id} references unknown required node ${nodeId}.`,
        { routeId: route.id, nodeId }));
    }
  });
  if (!isSubsequence(route.requiredNodeIds, chain)) {
    issues.push(issue('REQUIRED_NODE_ORDER_INVALID',
      `Route ${route.id} requiredNodeIds are not an ordered subsequence of its segment chain.`,
      { routeId: route.id }));
  }
}

function validateRouteEndpoints(
  route: RoadCorridorRoute,
  chain: readonly string[],
  nodeById: ReadonlyMap<string, RoadCorridorNode>,
  endpointById: ReadonlyMap<string, RoadCorridorEndpoint>,
  issues: RoadCorridorIssue[],
): void {
  if (chain.length === 0) return;
  const startNode = nodeById.get(chain[0]);
  const goalNode = nodeById.get(chain[chain.length - 1]);
  const startEndpoint = endpointById.get(route.startEndpointId);
  const goalEndpoint = endpointById.get(route.goalEndpointId);
  if (startNode && startEndpoint && !pointInPolygonInclusive(startNode.point, startEndpoint.accessPolygon)) {
    issues.push(issue('SEGMENT_ENDPOINT_MISMATCH',
      `Route ${route.id} start node is outside endpoint ${startEndpoint.id} accessPolygon.`,
      { routeId: route.id, nodeId: startNode.id, point: startNode.point }));
  }
  if (goalNode && goalEndpoint && !pointInPolygonInclusive(goalNode.point, goalEndpoint.accessPolygon)) {
    issues.push(issue('SEGMENT_ENDPOINT_MISMATCH',
      `Route ${route.id} goal node is outside endpoint ${goalEndpoint.id} accessPolygon.`,
      { routeId: route.id, nodeId: goalNode.id, point: goalNode.point }));
  }
}

function buildRouteNodeChain(
  routeId: string,
  segments: readonly RoadCorridorSegment[],
  issues: RoadCorridorIssue[],
): string[] {
  if (segments.length === 0) return [];
  const chain = [segments[0].fromNodeId, segments[0].toNodeId];
  for (let index = 1; index < segments.length; index += 1) {
    const previous = segments[index - 1];
    const current = segments[index];
    if (previous.toNodeId !== current.fromNodeId) {
      issues.push(issue('ROUTE_SEGMENT_CHAIN_BROKEN',
        `Route ${routeId} jumps from ${previous.toNodeId} to ${current.fromNodeId}.`,
        { routeId, segmentId: current.id }));
    }
    chain.push(current.toNodeId);
  }
  return chain;
}

function missingSegmentResult(routeId: string, segmentId: string): RoadCorridorSegmentCheckResult {
  const missingIssue = issue('UNKNOWN_REFERENCE',
    `Route ${routeId} references missing segment ${segmentId}.`,
    { routeId, segmentId });
  return {
    segmentId,
    pass: false,
    sampleCount: 0,
    outsideCorridorSampleCount: 0,
    bridgeDeckRejectedSampleCount: 0,
    navigationRejectedSampleCount: 0,
    issues: [missingIssue],
  };
}

function requireRoute(contract: RoadCorridorContractV1, routeId: string): RoadCorridorRoute {
  const route = contract.routes.find((value) => value.id === routeId);
  if (!route) throw new Error(`Unknown road-corridor route: ${routeId}`);
  return route;
}

function validateUniqueIds(
  label: string,
  values: readonly { id: string }[],
  issues: RoadCorridorIssue[],
): void {
  const seen = new Set<string>();
  values.forEach((value) => {
    if (seen.has(value.id)) {
      issues.push(issue('DUPLICATE_ID', `Duplicate ${label} id: ${value.id}.`));
    }
    seen.add(value.id);
  });
}

function validatePoint(value: unknown, path: string, issues: RoadCorridorIssue[]): void {
  if (!isRecord(value) || !isFiniteNumber(value.x) || !isFiniteNumber(value.y)) {
    issues.push(issue('INVALID_NUMBER', `${path} must be a finite {x,y} point.`));
  }
}

function validateWorldPoint(value: unknown, path: string, issues: RoadCorridorIssue[]): void {
  if (!isRecord(value)
    || !isFiniteNumber(value.x)
    || !isFiniteNumber(value.y)
    || !isFiniteNumber(value.z)) {
    issues.push(issue('INVALID_NUMBER', `${path} must be a finite {x,y,z} point.`));
  }
}

function validatePolyline(value: unknown, path: string, issues: RoadCorridorIssue[]): void {
  const points = requireArray(value, path, issues);
  if (points.length < 2) {
    issues.push(issue('INVALID_POLYGON', `${path} must contain at least two points.`));
  }
  points.forEach((point, index) => validatePoint(point, `${path}[${index}]`, issues));
}

function validatePolygon(
  value: unknown,
  path: string,
  issues: RoadCorridorIssue[],
  allowEmpty = false,
): void {
  const points = requireArray(value, path, issues);
  if (!(allowEmpty && points.length === 0) && points.length < 3) {
    issues.push(issue('INVALID_POLYGON', `${path} must contain at least three points.`));
  }
  points.forEach((point, index) => validatePoint(point, `${path}[${index}]`, issues));
  if (points.length >= 3 && points.every(isPoint) && Math.abs(polygonArea(points)) <= Number.EPSILON) {
    issues.push(issue('INVALID_POLYGON', `${path} has zero area.`));
  }
}

function validateStringArray(
  value: unknown,
  path: string,
  issues: RoadCorridorIssue[],
  allowEmpty: boolean,
): void {
  const items = requireArray(value, path, issues);
  if (!allowEmpty && items.length === 0) {
    issues.push(issue('INVALID_CONTRACT_SHAPE', `${path} must not be empty.`));
  }
  items.forEach((item, index) => requireString(item, `${path}[${index}]`, issues));
}

function requireArray(value: unknown, path: string, issues: RoadCorridorIssue[]): unknown[] {
  if (Array.isArray(value)) return value;
  issues.push(issue('INVALID_CONTRACT_SHAPE', `${path} must be an array.`));
  return [];
}

function requireString(value: unknown, path: string, issues: RoadCorridorIssue[]): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    issues.push(issue('INVALID_CONTRACT_SHAPE', `${path} must be a non-empty string.`));
  }
}

function requireBoolean(value: unknown, path: string, issues: RoadCorridorIssue[]): void {
  if (typeof value !== 'boolean') {
    issues.push(issue('INVALID_CONTRACT_SHAPE', `${path} must be a boolean.`));
  }
}

function requirePositiveNumber(value: unknown, path: string, issues: RoadCorridorIssue[]): void {
  if (!isFiniteNumber(value) || value <= 0) {
    issues.push(issue('INVALID_NUMBER', `${path} must be a positive finite number.`));
  }
}

function requireNonNegativeNumber(value: unknown, path: string, issues: RoadCorridorIssue[]): void {
  if (!isFiniteNumber(value) || value < 0) {
    issues.push(issue('INVALID_NUMBER', `${path} must be a non-negative finite number.`));
  }
}

function requireLiteral(
  value: unknown,
  expected: string | number,
  path: string,
  issues: RoadCorridorIssue[],
): void {
  if (value !== expected) {
    issues.push(issue('INVALID_CONTRACT_SHAPE', `${path} must be ${String(expected)}.`));
  }
}

function requireOneOf(
  value: unknown,
  choices: readonly string[],
  path: string,
  issues: RoadCorridorIssue[],
): void {
  if (typeof value !== 'string' || !choices.includes(value)) {
    issues.push(issue('INVALID_CONTRACT_SHAPE', `${path} must be one of: ${choices.join(', ')}.`));
  }
}

function issue(
  code: RoadCorridorIssueCode,
  message: string,
  context: Partial<Omit<RoadCorridorIssue, 'severity' | 'code' | 'message'>> = {},
): RoadCorridorIssue {
  return { severity: 'ERROR', code, message, ...context };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPoint(value: unknown): value is Point {
  return isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y);
}

function positiveOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function polygonArea(points: readonly Point[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    area += current.x * next.y - next.x * current.y;
  }
  return area / 2;
}

function pointDistance(left: Point, right: Point): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function distanceToSegment(point: Point, start: Point, end: Point): number {
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  if (deltaX === 0 && deltaY === 0) return pointDistance(point, start);
  const ratio = Math.max(0, Math.min(1,
    ((point.x - start.x) * deltaX + (point.y - start.y) * deltaY)
      / (deltaX * deltaX + deltaY * deltaY)));
  return pointDistance(point, {
    x: start.x + ratio * deltaX,
    y: start.y + ratio * deltaY,
  });
}

function findPointWithinTolerance(
  points: readonly Point[],
  target: Point,
  tolerance: number,
  startIndex: number,
): number {
  for (let index = startIndex; index < points.length; index += 1) {
    if (pointDistance(points[index], target) <= tolerance) return index;
  }
  return -1;
}

function isSubsequence(required: readonly string[], chain: readonly string[]): boolean {
  let cursor = 0;
  for (const id of chain) {
    if (required[cursor] === id) cursor += 1;
  }
  return cursor === required.length;
}

function sum<T>(values: readonly T[], select: (value: T) => number): number {
  return values.reduce((total, value) => total + select(value), 0);
}
