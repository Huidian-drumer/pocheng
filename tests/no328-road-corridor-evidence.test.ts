import { describe, expect, it } from 'vitest';
import type { GroundNavigationMap } from '../src/game/g1/groundNavigation';
import {
  buildRoadCorridorEvidence,
  createRoadCorridorDerivedNavigationMap,
  type RoadCorridorCanonicalMapInput,
  type RoadCorridorEvidenceIdentity,
} from '../src/game/no328-road-corridor/RoadCorridorEvidence';
import type { RoadCorridorContractV1 } from '../src/game/no328-road-corridor/RoadCorridorContract';

describe('NO328 original road corridor evidence', () => {
  it('appends structure footprints without mutating the canonical map', () => {
    const canonical = canonicalNavigation();
    const originalJson = JSON.stringify(canonical);
    const derived = createRoadCorridorDerivedNavigationMap(canonical, routeContract());

    expect(JSON.stringify(canonical)).toBe(originalJson);
    expect(derived.obstacles.map((obstacle) => obstacle.id)).toEqual([
      'canonical-rock',
      'road-contract-structure:BASE_BUILDING',
      'road-contract-structure:CORE_BUILDING',
    ]);
  });

  it('moves one authoritative squad through the ordered road and bridge nodes at 50 ms', () => {
    const contract = routeContract();
    const canonical: RoadCorridorCanonicalMapInput = {
      contentHash: contract.canonicalMapHash,
      groundNavigation: canonicalNavigation(),
    };
    const evidence = buildRoadCorridorEvidence(contract, canonical, identity(contract), {
      generatedAtUtc: '2026-10-08T00:00:00.000Z',
    });
    const proof = evidence.movementProofs[0];

    expect(evidence.executionScope).toMatchObject({
      fixedStepMilliseconds: 50,
      ai: false,
      damage: false,
      fullMatch: false,
      presentationTransformAnimationUsedAsProof: false,
    });
    expect(proof.pass).toBe(true);
    expect(proof.reachedGoalEndpoint).toBe(true);
    expect(proof.requiredNodeOrderPreserved).toBe(true);
    expect(proof.outsideCorridorSampleCount).toBe(0);
    expect(proof.navigationRejectedSampleCount).toBe(0);
    expect(proof.waterCenterIntersections).toEqual([]);
    expect(proof.bridgeVisits).toEqual([
      expect.objectContaining({
        segmentId: 'S1_BRIDGE',
        enteredBeforeExit: true,
        samplesOutsideDeckWhileInsideBridgeCorridor: 0,
      }),
    ]);
    expect(proof.trace.length).toBeGreaterThan(10);
    expect(proof.trace.every((point) =>
      Math.abs(point.elapsedSeconds - point.tick * 0.05) < 0.0001)).toBe(true);
    expect(evidence.summary.allDeclaredValidRoutesPass).toBe(true);
  });
});

function routeContract(): RoadCorridorContractV1 {
  return {
    schemaVersion: 1,
    contractId: 'SYNTHETIC_ROUTE_EVIDENCE',
    contractVersion: '1.0.0',
    contractHash: 'sha256:synthetic-contract',
    sourceScenePath: 'Assets/Source.unity',
    sourceSceneHash: 'sha256:source',
    protectedScenePath: 'Assets/Protected.unity',
    protectedSceneHash: 'sha256:protected',
    canonicalMapPath: 'config/maps/synthetic.json',
    canonicalMapHash: 'sha256:synthetic-map',
    coordinateMapping: {
      gameplayOrigin: { x: 0, y: 0 },
      worldOrigin: { x: 0, y: 0, z: 0 },
      gameXWorldAxis: { x: 1, y: 0, z: 0 },
      gameYWorldAxis: { x: 0, y: 0, z: -1 },
      worldUnitsPerGameplayUnit: 0.1,
      north: 'NEGATIVE_GAME_Y',
    },
    navigationPolicy: {
      sampleSpacing: 2,
      groundClearance: 4,
      requiredNodeTolerance: 4,
      shortcutPolicy: 'CORRIDOR_AND_NAVIGATION_VALIDATED_ONLY',
      offCorridorPolicy: 'REJECT',
      bridgeCrossingPolicy: 'DECK_POLYGON_REQUIRED',
      postCombatPolicy: 'RETURN_TO_ASSIGNED_ROUTE',
    },
    structureFootprints: [
      {
        id: 'BASE_BUILDING',
        kind: 'BARRACKS',
        polygon: rectangle(0, 30, 5, 70),
        sourceHierarchyPath: 'Towers/Base',
        sourceObjectName: 'Base',
      },
      {
        id: 'CORE_BUILDING',
        kind: 'BARRACKS',
        polygon: rectangle(200, 80, 215, 120),
        sourceHierarchyPath: 'Towers/Core',
        sourceObjectName: 'Core',
      },
    ],
    endpoints: [
      {
        id: 'BASE_EXIT',
        kind: 'ATTACKER_EXIT',
        point: { x: 20, y: 50 },
        accessPolygon: rectangle(15, 45, 25, 55),
        relatedStructureId: 'BASE_BUILDING',
        mustBeOutsideRelatedFootprint: true,
        sourceHierarchyPath: 'Towers/Base/Exit',
        sourceObjectName: 'Exit',
      },
      {
        id: 'CORE_APPROACH',
        kind: 'DEFENDER_CORE_APPROACH',
        point: { x: 180, y: 100 },
        accessPolygon: rectangle(175, 95, 185, 105),
        relatedStructureId: 'CORE_BUILDING',
        mustBeOutsideRelatedFootprint: true,
        sourceHierarchyPath: 'Towers/Core/Approach',
        sourceObjectName: 'Approach',
      },
    ],
    nodes: [
      node('N0', { x: 20, y: 50 }, 'BASE_EXIT'),
      node('N1', { x: 80, y: 50 }, 'BRIDGE_ENTRY'),
      node('N2', { x: 120, y: 50 }, 'BRIDGE_EXIT'),
      node('N3', { x: 120, y: 100 }, 'ROAD_TURN'),
      node('N4', { x: 180, y: 100 }, 'CORE_APPROACH'),
    ],
    routes: [{
      id: 'YELLOW',
      label: 'Synthetic bridge route',
      status: 'VALID',
      invalidReason: '',
      tacticalRole: 'SIDE_APPROACH',
      startEndpointId: 'BASE_EXIT',
      goalEndpointId: 'CORE_APPROACH',
      orderedSegmentIds: ['S0', 'S1_BRIDGE', 'S2', 'S3'],
      requiredNodeIds: ['N0', 'N1', 'N2', 'N3', 'N4'],
    }],
    segments: [
      segment('S0', 'N0', 'N1', [{ x: 20, y: 50 }, { x: 50, y: 50 }, { x: 80, y: 50 }], rectangle(15, 30, 85, 70)),
      {
        ...segment('S1_BRIDGE', 'N1', 'N2', [{ x: 80, y: 50 }, { x: 100, y: 50 }, { x: 120, y: 50 }], rectangle(75, 35, 125, 65)),
        kind: 'BRIDGE',
        deckPolygon: rectangle(75, 35, 125, 65),
        sourceHierarchyPath: 'Structures/Bridge',
        sourceObjectName: 'Bridge',
      },
      segment('S2', 'N2', 'N3', [{ x: 120, y: 50 }, { x: 120, y: 75 }, { x: 120, y: 100 }], rectangle(100, 45, 140, 105)),
      segment('S3', 'N3', 'N4', [{ x: 120, y: 100 }, { x: 150, y: 100 }, { x: 180, y: 100 }], rectangle(115, 80, 185, 120)),
    ],
  };
}

function canonicalNavigation(): GroundNavigationMap {
  return {
    bounds: { width: 220, height: 160 },
    playableArea: rectangle(0, 0, 220, 160),
    obstacles: [{ id: 'canonical-rock', points: rectangle(20, 130, 30, 140) }],
    gridSize: 5,
  };
}

function identity(contract: RoadCorridorContractV1): RoadCorridorEvidenceIdentity {
  return {
    contractPath: 'contract.json',
    contractFileHash: 'sha256:file',
    computedContractHash: contract.contractHash,
    canonicalMapPath: contract.canonicalMapPath,
    canonicalMapFileHash: 'sha256:map-file',
    sourceSceneResolvedPath: contract.sourceScenePath,
    sourceSceneFileHash: contract.sourceSceneHash,
    protectedSceneResolvedPath: contract.protectedScenePath,
    protectedSceneFileHash: contract.protectedSceneHash,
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
    halfWidth: 20,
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
