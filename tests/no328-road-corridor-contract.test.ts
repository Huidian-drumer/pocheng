import { describe, expect, it } from 'vitest';
import type { GroundNavigationMap } from '../src/game/g1/groundNavigation';
import {
  checkPolylineAgainstRoadCorridorRoute,
  checkRoadCorridorRoute,
  createGroundNavigationHooks,
  loadRoadCorridorContract,
  type RoadCorridorContractV1,
  validateRequiredNodeOrder,
  validateRoadCorridorContract,
  validateSegmentSamplesRemainInCorridor,
} from '../src/game/no328-road-corridor/RoadCorridorContract';

function syntheticContract(): RoadCorridorContractV1 {
  return {
    schemaVersion: 1,
    contractId: 'NO328_TEST_ROAD_CONTRACT',
    contractVersion: 'TEST_1',
    contractHash: 'sha256:test',
    sourceScenePath: 'Assets/Source.unity',
    sourceSceneHash: 'sha256:source',
    protectedScenePath: 'Assets/Protected.unity',
    protectedSceneHash: 'sha256:protected',
    canonicalMapPath: 'config/maps/test.json',
    canonicalMapHash: 'sha256:map',
    coordinateMapping: {
      gameplayOrigin: { x: 0, y: 0 },
      worldOrigin: { x: 0, y: 0, z: 0 },
      gameXWorldAxis: { x: 1, y: 0, z: 0 },
      gameYWorldAxis: { x: 0, y: 0, z: -1 },
      worldUnitsPerGameplayUnit: 0.1,
      north: 'NEGATIVE_GAME_Y',
    },
    navigationPolicy: {
      sampleSpacing: 1,
      groundClearance: 0,
      requiredNodeTolerance: 0.75,
      shortcutPolicy: 'CORRIDOR_AND_NAVIGATION_VALIDATED_ONLY',
      offCorridorPolicy: 'REJECT',
      bridgeCrossingPolicy: 'DECK_POLYGON_REQUIRED',
      postCombatPolicy: 'RETURN_TO_ASSIGNED_ROUTE',
    },
    structureFootprints: [
      {
        id: 'BASE_BUILDING',
        kind: 'BARRACKS',
        polygon: rectangle(-4, -4, -1, 4),
        sourceHierarchyPath: 'Towers/Base',
        sourceObjectName: 'Base',
      },
      {
        id: 'CORE_BUILDING',
        kind: 'BARRACKS',
        polygon: rectangle(19, 6, 24, 14),
        sourceHierarchyPath: 'Towers/Core',
        sourceObjectName: 'Core',
      },
    ],
    endpoints: [
      {
        id: 'BASE_EXIT',
        kind: 'ATTACKER_EXIT',
        point: { x: 0, y: 0 },
        accessPolygon: rectangle(-0.5, -1, 1, 1),
        relatedStructureId: 'BASE_BUILDING',
        mustBeOutsideRelatedFootprint: true,
        sourceHierarchyPath: 'Towers/Base/Exit',
        sourceObjectName: 'Exit',
      },
      {
        id: 'CORE_APPROACH',
        kind: 'DEFENDER_CORE_APPROACH',
        point: { x: 20, y: 4 },
        accessPolygon: rectangle(19, 3, 21, 5),
        relatedStructureId: 'CORE_BUILDING',
        mustBeOutsideRelatedFootprint: true,
        sourceHierarchyPath: 'Towers/Core/Forecourt',
        sourceObjectName: 'Forecourt',
      },
    ],
    nodes: [
      node('N0', { x: 0, y: 0 }, 'BASE_EXIT'),
      node('N1', { x: 8, y: 0 }, 'BRIDGE_ENTRY'),
      node('N2', { x: 12, y: 0 }, 'BRIDGE_EXIT'),
      node('N3', { x: 12, y: 4 }, 'ROAD_TURN'),
      node('N4', { x: 20, y: 4 }, 'CORE_APPROACH'),
    ],
    routes: [{
      id: 'YELLOW',
      label: 'Yellow surveyed route',
      status: 'VALID',
      invalidReason: '',
      tacticalRole: 'SIDE_APPROACH',
      startEndpointId: 'BASE_EXIT',
      goalEndpointId: 'CORE_APPROACH',
      orderedSegmentIds: ['S0', 'S1', 'S2', 'S3'],
      requiredNodeIds: ['N0', 'N1', 'N2', 'N3', 'N4'],
    }],
    segments: [
      segment('S0', 'N0', 'N1', [{ x: 0, y: 0 }, { x: 8, y: 0 }], rectangle(-0.5, -1, 8.5, 1)),
      {
        ...segment('S1', 'N1', 'N2', [{ x: 8, y: 0 }, { x: 12, y: 0 }], rectangle(7.5, -1, 12.5, 1)),
        kind: 'BRIDGE',
        deckPolygon: rectangle(7.5, -0.75, 12.5, 0.75),
        sourceHierarchyPath: 'Structures/Bridge',
        sourceObjectName: 'Bridge',
      },
      segment('S2', 'N2', 'N3', [{ x: 12, y: 0 }, { x: 12, y: 4 }], rectangle(11, -0.5, 13, 4.5)),
      segment('S3', 'N3', 'N4', [{ x: 12, y: 4 }, { x: 20, y: 4 }], rectangle(11.5, 3, 20.5, 5)),
    ],
  };
}

function node(
  id: string,
  point: { x: number; y: number },
  kind: RoadCorridorContractV1['nodes'][number]['kind'],
): RoadCorridorContractV1['nodes'][number] {
  return {
    id,
    routeId: 'YELLOW',
    point,
    kind,
    source: {
      scenePath: 'Assets/Source.unity',
      hierarchyPath: `Survey/${id}`,
      measurement: 'LOCAL_SCENE_SURVEY',
      note: '',
    },
  };
}

function segment(
  id: string,
  fromNodeId: string,
  toNodeId: string,
  centerlinePoints: { x: number; y: number }[],
  corridorPolygon: { x: number; y: number }[],
): RoadCorridorContractV1['segments'][number] {
  return {
    id,
    routeId: 'YELLOW',
    fromNodeId,
    toNodeId,
    kind: 'ROAD',
    centerlinePoints,
    halfWidth: 1,
    corridorPolygon,
    deckPolygon: [],
    sourceHierarchyPath: `Ground/${id}`,
    sourceObjectName: id,
  };
}

function rectangle(minX: number, minY: number, maxX: number, maxY: number) {
  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
}

describe('RoadCorridorContract', () => {
  it('loads a JsonUtility-friendly contract and resolves its ordered route', () => {
    const contract = syntheticContract();
    const loaded = loadRoadCorridorContract(JSON.stringify(contract));

    expect(loaded.contractId).toBe('NO328_TEST_ROAD_CONTRACT');
    expect(validateRoadCorridorContract(loaded)).toEqual({ valid: true, issues: [] });
    expect(checkRoadCorridorRoute(loaded, 'YELLOW')).toMatchObject({
      pass: true,
      requiredNodeOrderPreserved: true,
      outsideCorridorSampleCount: 0,
      bridgeDeckRejectedSampleCount: 0,
    });
  });

  it('rejects a sampled centerline that cuts outside its surveyed road corridor', () => {
    const contract = syntheticContract();
    const badSegment = {
      ...contract.segments[2],
      centerlinePoints: [
        { x: 12, y: 0 },
        { x: 16, y: 0 },
        { x: 12, y: 4 },
      ],
    };

    const result = validateSegmentSamplesRemainInCorridor(badSegment, { sampleSpacing: 0.25 });

    expect(result.pass).toBe(false);
    expect(result.outsideCorridorSampleCount).toBeGreaterThan(0);
    expect(result.issues.some((entry) => entry.code === 'SEGMENT_OUTSIDE_CORRIDOR')).toBe(true);
  });

  it('rejects a shortcut trajectory even when its endpoints are legal', () => {
    const contract = syntheticContract();
    const shortcut = [
      { x: 0, y: 0 },
      { x: 20, y: 4 },
    ];

    const result = checkPolylineAgainstRoadCorridorRoute(contract, 'YELLOW', shortcut, {
      sampleSpacing: 0.25,
    });

    expect(result.pass).toBe(false);
    expect(result.outsideCorridorSampleCount).toBeGreaterThan(0);
    expect(result.requiredNodeOrder.preserved).toBe(false);
  });

  it('detects required road and bridge nodes visited out of order', () => {
    const contract = syntheticContract();
    const reversedMiddle = [
      { x: 0, y: 0 },
      { x: 12, y: 4 },
      { x: 12, y: 0 },
      { x: 8, y: 0 },
      { x: 20, y: 4 },
    ];

    const result = validateRequiredNodeOrder(contract, 'YELLOW', reversedMiddle, 0.25);

    expect(result.preserved).toBe(false);
    expect(result.outOfOrderNodeIds.length + result.missingNodeIds.length).toBeGreaterThan(0);
  });

  it('checks samples against canonical navigation obstacles through an adapter hook', () => {
    const contract = syntheticContract();
    const navigationMap: GroundNavigationMap = {
      bounds: { width: 30, height: 20 },
      playableArea: rectangle(0, -2, 25, 15),
      obstacles: [{ id: 'BLOCKED_ROAD', points: rectangle(4, -1.5, 6, 1.5) }],
      gridSize: 1,
    };

    const result = checkRoadCorridorRoute(contract, 'YELLOW', {
      sampleSpacing: 0.25,
      navigationHooks: createGroundNavigationHooks(navigationMap),
    });

    expect(result.pass).toBe(false);
    expect(result.navigationRejectedSampleCount).toBeGreaterThan(0);
    expect(result.issues.some((entry) => entry.code === 'SEGMENT_NAVIGATION_BLOCKED')).toBe(true);
  });

  it('requires bridge deck geometry and validates endpoint footprints', () => {
    const contract = syntheticContract();
    contract.segments[1].deckPolygon = [];
    contract.endpoints[0].point = { x: -2, y: 0 };
    contract.endpoints[0].accessPolygon = rectangle(-3, -1, -1, 1);

    const result = validateRoadCorridorContract(contract);

    expect(result.valid).toBe(false);
    expect(result.issues.some((entry) => entry.code === 'BRIDGE_DECK_MISSING')).toBe(true);
    expect(result.issues.some((entry) => entry.code === 'ENDPOINT_INSIDE_STRUCTURE')).toBe(true);
  });
});
