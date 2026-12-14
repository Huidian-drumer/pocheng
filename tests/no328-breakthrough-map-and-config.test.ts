import { describe, expect, it } from 'vitest';
import b0ConfigJson from '../config/rules/NO328_BREAKTHROUGH_DEV_TEST_CONFIG_B0.json';
import { findGroundPath, isGroundPointWalkable } from '../src/game/g1/groundNavigation';
import { G1_ACTIVE_ROLES, G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import { G4_PLAYABILITY_TIMING_CANDIDATE_A } from '../src/game/g4/G4FirstPlayableConfig';
import { NO328_BREAKTHROUGH_B0 } from '../src/game/breakthrough/BreakthroughB0Config';
import {
  BREAKTHROUGH_BUNDLE_ID,
  BREAKTHROUGH_RULES_BUILD_HASH,
  BREAKTHROUGH_RULES_BUILD_ID,
} from '../src/game/breakthrough/BreakthroughBuildIdentity';
import { NO328_BREAKTHROUGH_MAP } from '../src/game/breakthrough/BreakthroughMap';
import { buildBreakthroughPathEvidence } from '../src/game/breakthrough/BreakthroughPathEvidence';
import { BREAKTHROUGH_MODE_ID } from '../src/game/breakthrough/types';

describe('NO328 Breakthrough B0 authority', () => {
  it('expands every B0 formula from the currently selected shared unit values', () => {
    expect(NO328_BREAKTHROUGH_B0).toEqual(b0ConfigJson);
    expect(NO328_BREAKTHROUGH_B0.configId).toBe('NO328_BREAKTHROUGH_DEV_TEST_CONFIG_B0');
    expect(NO328_BREAKTHROUGH_B0.status).toBe('DEV_TEST_CONFIG_NOT_FINAL_BALANCE');
    expect(NO328_BREAKTHROUGH_B0.fixedStepSeconds).toBe(0.05);
    expect(NO328_BREAKTHROUGH_B0.preparationSeconds).toBe(15);
    expect(NO328_BREAKTHROUGH_B0.combatSeconds).toBe(150);
    expect(NO328_BREAKTHROUGH_B0.tower.maxHp).toBe(G1_ROLE_DEFINITIONS.infantry.maxHp * 4);
    expect(NO328_BREAKTHROUGH_B0.core.maxHp).toBe(G1_ROLE_DEFINITIONS.infantry.maxHp * 6);
    expect(NO328_BREAKTHROUGH_B0.tower.baseDamage).toBe(G1_ROLE_DEFINITIONS.archer.baseDamage);
    expect(NO328_BREAKTHROUGH_B0.tower.range).toBe(G1_ROLE_DEFINITIONS.archer.attackRange * 1.15);
    expect(NO328_BREAKTHROUGH_B0.ordinaryDamageMultiplier)
      .toBe(G4_PLAYABILITY_TIMING_CANDIDATE_A.combatDamageMultiplier);
    expect(NO328_BREAKTHROUGH_B0.tower.resolvedDamage).toBeCloseTo(
      G1_ROLE_DEFINITIONS.archer.baseDamage * G4_PLAYABILITY_TIMING_CANDIDATE_A.combatDamageMultiplier,
      10,
    );
    expect(NO328_BREAKTHROUGH_B0.tower.projectileFlightTicks).toBe(6);
    expect(NO328_BREAKTHROUGH_B0.tower.attackIntervalTicks).toBe(30);
    expect(NO328_BREAKTHROUGH_B0.pursuit.maxTicks).toBe(40);
    expect(NO328_BREAKTHROUGH_B0.pursuit.maxDistanceFromOrigin).toBe(77.5);
    expect(BREAKTHROUGH_RULES_BUILD_ID)
      .toBe('NO328_BREAKTHROUGH_RULES_BUILD_2026_09_28_R5_FRONTAGE_CAPACITY_FIX');
    expect(BREAKTHROUGH_RULES_BUILD_HASH)
      .toBe('sha256:c04b890e6929f5ac65e5fdcbb40b5f0e6dda64cea40407db1f24197f0f1cf4db');
    expect(BREAKTHROUGH_BUNDLE_ID).toBe('no328-breakthrough-gameplay-host');
  });
});

describe('NO328 Breakthrough real scene binding', () => {
  it('loads the versioned frontage-repair scene binding while preserving the mode identity', () => {
    const binding = NO328_BREAKTHROUGH_MAP.binding;
    expect(binding.modeId).toBe(BREAKTHROUGH_MODE_ID);
    expect(binding.layoutId).toBe(BREAKTHROUGH_MODE_ID);
    expect(binding.mapLayoutVersion).toBe('0.2.1');
    expect(binding.contentHash).toBe('sha256:199084d5ffc11f2541413b3c2edad7310e7fa3ccee35c2743d238c1f1f1b8488');
    expect(binding.navigationSource.layoutId).toBe('NO328_RUSH_RIVER_V1');
    expect(binding.coordinateMapping.worldUnitsPerGameplayUnit).toBe(0.1);
    expect(binding.sceneBinding.scenePath)
      .toBe('Assets/StrategyDefense/Breakthrough/Generated/Scenes/NO328_CORE_VISIBLE_STATION_LIVENESS_FIX_V1.unity');
    expect(binding.cameraBounds.defaultFocus).toEqual({ x: 449.975, y: 452.525 });
  });

  it('keeps every deployment, defender and attack station legal for the largest squad clearance', () => {
    const { binding, navigation } = NO328_BREAKTHROUGH_MAP;
    const clearance = G1_ROLE_DEFINITIONS.shield.radius;
    for (const zone of Object.values(binding.deploymentZones)) {
      expect(isGroundPointWalkable(navigation, zone.center, clearance), zone.id).toBe(true);
    }
    for (const [id, point] of Object.entries(binding.defenderAnchors)) {
      expect(isGroundPointWalkable(navigation, point, clearance), id).toBe(true);
    }
    for (const structure of Object.values(binding.structures)) {
      for (const station of structure.attackStations) {
        expect(isGroundPointWalkable(navigation, station, clearance), `${structure.id}:${JSON.stringify(station)}`)
          .toBe(true);
      }
    }
  });

  it('finds both distinct approaches to the tower and a legal post-tower path to the core', () => {
    const { binding, navigation } = NO328_BREAKTHROUGH_MAP;
    const clearance = G1_ROLE_DEFINITIONS.shield.radius;
    const towerStation = binding.structures.TOWER_01.attackStations[0];
    const coreStations = binding.structures.CORE_01.attackStations;
    const mainPath = findGroundPath(
      navigation,
      binding.deploymentZones.DEPLOY_MAIN.center,
      towerStation,
      clearance,
    );
    const flankPath = findGroundPath(
      navigation,
      binding.deploymentZones.DEPLOY_FLANK.center,
      towerStation,
      clearance,
    );
    expect(mainPath.length).toBeGreaterThan(0);
    expect(flankPath.length).toBeGreaterThan(0);
    expect(pathDistance(binding.deploymentZones.DEPLOY_FLANK.center, flankPath))
      .toBeGreaterThan(pathDistance(binding.deploymentZones.DEPLOY_MAIN.center, mainPath) + 100);
    expect(flankPath.slice(0, -1).length, JSON.stringify({ mainPath, flankPath })).toBeGreaterThanOrEqual(2);
    expect(flankPath.slice(0, -1).some((point) => point.x < 350)).toBe(true);

    for (const role of G1_ACTIVE_ROLES) {
      const path = coreStations
        .map((station) => findGroundPath(navigation, towerStation, station, G1_ROLE_DEFINITIONS[role].radius))
        .find((candidate) => candidate.length > 0);
      expect(path, role).toBeDefined();
    }
  });

  it('records the honest one-sided core attack surface imposed by the actual river topology', () => {
    const stations = NO328_BREAKTHROUGH_MAP.binding.structures.CORE_01.attackStations;
    expect(stations).toEqual([
      { x: 390, y: 530 },
      { x: 390, y: 545 },
      { x: 390, y: 560 },
    ]);
    expect(stations.every((station) => station.x < 410)).toBe(true);
  });

  it('measures actual navigation paths and proves the flank does not merge immediately', () => {
    const evidence = buildBreakthroughPathEvidence();
    expect(evidence.contentHash).toBe(NO328_BREAKTHROUGH_MAP.binding.contentHash);
    expect(evidence.routes.mainDeploymentToTowerNorthStation.distance).toBeGreaterThan(0);
    expect(evidence.routes.flankDeploymentToTowerNorthStation.distance)
      .toBeGreaterThan(evidence.routes.mainDeploymentToTowerNorthStation.distance + 100);
    expect(evidence.routes.towerNorthStationToCoreWestStation.distance).toBeGreaterThan(0);
    expect(evidence.routeRelationship).toMatchObject({
      firstSharedWaypoint: { x: 660, y: 386 },
      flankDoesNotImmediatelyMerge: true,
    });
    expect(evidence.routeRelationship.flankIndependentPrefixWaypointCount).toBeGreaterThanOrEqual(2);
  });
});

function pathDistance(start: { x: number; y: number }, path: readonly { x: number; y: number }[]): number {
  let distance = 0;
  let cursor = start;
  for (const point of path) {
    distance += Math.hypot(point.x - cursor.x, point.y - cursor.y);
    cursor = point;
  }
  return distance;
}

