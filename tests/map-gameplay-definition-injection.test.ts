import { describe, expect, it } from 'vitest';
import { G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import type { SquadState, VillageControlState } from '../src/game/g1/types';
import {
  FRONTIER_VILLAGE_MAP,
  LEGACY_FRONTIER_VILLAGE_LAYOUT_ID,
} from '../src/game/g2/FrontierVillageMap';
import {
  MapGameplayDefinitionRegistry,
  computeMapGameplayContentHash,
  validateMapGameplayDefinition,
} from '../src/game/g2/MapGameplayDefinition';
import type { MapGameplayDefinition } from '../src/game/g2/types';
import { ObjectiveCaptureSystem } from '../src/game/g2/ObjectiveCaptureSystem';
import { G3_DEFAULT_NORTH_WEST_CONFIG } from '../src/game/g3/G3DefenseConfig';
import { G3DefenseRuntime } from '../src/game/g3/G3DefenseRuntime';
import { DeploymentBattleSession } from '../src/game/g4/DeploymentBattleSession';
import { G45GameplayPresentationBridge } from '../src/presentation/g45/G45GameplayPresentationBridge';

describe('MapGameplayDefinition injection', () => {
  it('validates, clones and deeply freezes a registry definition', () => {
    const mutable = syntheticAlternateMap();
    const registry = new MapGameplayDefinitionRegistry();
    const registered = registry.register(mutable);

    expect(registry.get(registered.layoutId)).toBe(registered);
    expect(Object.isFrozen(registered)).toBe(true);
    expect(Object.isFrozen(registered.rallies.NORTH_RALLY.deploymentZone.center)).toBe(true);
    expect(Object.isFrozen(registered.defense.reinforcementSpawnPoints)).toBe(true);
    mutable.rallies.NORTH_RALLY.anchor.x = 999;
    expect(registered.rallies.NORTH_RALLY.anchor.x).toBe(150);
    expect(() => registry.register(syntheticAlternateMap())).toThrow(/already registered/);
  });

  it('keeps the legacy definition as the zero-configuration default', () => {
    const session = new DeploymentBattleSession({ aiEnabled: false });
    const bridge = new G45GameplayPresentationBridge({ aiEnabled: false });

    expect(session.getSnapshot().runtime).toMatchObject({
      mapId: 'MAP01_FRONTIER_VILLAGE',
      layoutId: LEGACY_FRONTIER_VILLAGE_LAYOUT_ID,
    });
    expect(bridge.getSnapshot()).toMatchObject({
      mapId: FRONTIER_VILLAGE_MAP.mapId,
      layoutId: FRONTIER_VILLAGE_MAP.layoutId,
      layoutVersion: FRONTIER_VILLAGE_MAP.layoutVersion,
      contentHash: FRONTIER_VILLAGE_MAP.contentHash,
      coordinateContract: {
        gameplayOrigin: FRONTIER_VILLAGE_MAP.coordinateMapping.gameplayOrigin,
        worldOrigin: FRONTIER_VILLAGE_MAP.coordinateMapping.worldOrigin,
        worldUnitsPerGameplayUnit: FRONTIER_VILLAGE_MAP.coordinateMapping.worldUnitsPerGameplayUnit,
        mappingAuthority: 'MAP_GAMEPLAY_DEFINITION',
      },
    });
  });

  it('poisons legacy coordinates across deployment, G2 observation, G3 fixture and G45', () => {
    const mapDefinition = validateMapGameplayDefinition(syntheticAlternateMap());
    const session = new DeploymentBattleSession({ aiEnabled: false, mapDefinition });

    expect(session.previewObjectiveForRally('NORTH_RALLY')).toBe('WORKSHOP');
    expect(session.startEarly()).toBe(true);
    expect(session.selectDeploymentRole('shield')).toEqual({ accepted: true, reason: 'OK' });
    const deploymentPoint = mapDefinition.rallies.NORTH_RALLY.deploymentZone.center;
    const result = session.deploySelectedAt('NORTH_RALLY', deploymentPoint, 'alternate-layout-deploy');
    expect(result).toMatchObject({
      accepted: true,
      squadId: 'blue-shield-secondary',
      targetObjectiveId: 'WORKSHOP',
    });
    const spawned = session.getSnapshot().runtime.control.squads
      .find((squad) => squad.squadId === result.squadId);
    expect(spawned?.position).toEqual(deploymentPoint);
    expect(spawned?.rally).toEqual(mapDefinition.rallies.NORTH_RALLY.anchor);
    expect(spawned?.position).not.toEqual(FRONTIER_VILLAGE_MAP.rallies.NORTH_RALLY.deploymentZone.center);
    expect(session.getObservation().objectives.find((objective) => objective.id === 'COMMAND')?.position)
      .toEqual(mapDefinition.objectives.COMMAND.position);

    const capture = new ObjectiveCaptureSystem(G3_DEFAULT_NORTH_WEST_CONFIG, undefined, mapDefinition);
    const captureState = controlWithSingleAttackerAt(mapDefinition.objectives.COMMAND.position);
    for (let tick = 0; tick < 200; tick += 1) {
      captureState.tick += 1;
      capture.step(captureState, 0.05);
    }
    expect(capture.getHalfStatus()).toBe('CORE_SUCCESS');

    const g3 = new G3DefenseRuntime({
      config: G3_DEFAULT_NORTH_WEST_CONFIG,
      mapDefinition,
      aiEnabled: true,
      deferAttackerDeployment: true,
    });
    expect(g3.getFixture().mapDefinition.layoutId).toBe(mapDefinition.layoutId);
    expect(g3.getFixture().reserveAnchor).toEqual(mapDefinition.defense.reserveAnchor);
    expect(g3.getFixture().defenderRoster.find((entry) => entry.squadId === 'red-shield-command')?.defenseAnchor)
      .toEqual(mapDefinition.defense.garrisonAnchors.commandShield);
    g3.step();
    expect(g3.getAIDebugView().assignments).toEqual(expect.arrayContaining([
      expect.objectContaining({
        squadId: 'red-shield-command',
        targetPosition: mapDefinition.defense.garrisonAnchors.commandShield,
      }),
    ]));

    const bridge = new G45GameplayPresentationBridge({ aiEnabled: false, mapDefinition });
    expect(bridge.getSnapshot()).toMatchObject({
      layoutId: 'SYNTHETIC_ALTERNATE_POISONED_COORDINATES',
      layoutVersion: 'test-1',
      contentHash: mapDefinition.contentHash,
      coordinateContract: {
        gameplayOrigin: { x: 600, y: 450 },
        worldOrigin: { x: 11, y: 2, z: -7 },
        worldUnitsPerGameplayUnit: 0.05,
      },
    });
    expect(bridge.getSnapshot().activeDeploymentZones.find((zone) => zone.rallyId === 'NORTH_RALLY')?.center)
      .toEqual(deploymentPoint);
  });

  it('rejects stale or internally inconsistent exported definitions before Simulation starts', () => {
    const badVersion = syntheticAlternateMap();
    (badVersion as { schemaVersion: number }).schemaVersion = 99;
    expect(() => validateMapGameplayDefinition(badVersion)).toThrow(/schemaVersion/);

    const badBounds = syntheticAlternateMap();
    badBounds.groundNavigation.bounds.width = 1199;
    badBounds.contentHash = computeMapGameplayContentHash(badBounds);
    expect(() => validateMapGameplayDefinition(badBounds)).toThrow(/exactly match/);

    const staleHash = syntheticAlternateMap();
    staleHash.objectives.COMMAND.position.x += 1;
    expect(() => validateMapGameplayDefinition(staleHash)).toThrow(/contentHash mismatch/);
  });
});

function syntheticAlternateMap(): MapGameplayDefinition {
  const zone = (x: number, y: number, radius: number) => ({ center: { x, y }, radius });
  const definition: MapGameplayDefinition = {
    schemaVersion: 1,
    mapId: 'MAP01_FRONTIER_VILLAGE',
    layoutId: 'SYNTHETIC_ALTERNATE_POISONED_COORDINATES',
    layoutVersion: 'test-1',
    contentHash: 'sha256:pending',
    orientationKey: 'FIXED_WORLD_NORTH',
    world: { width: 1200, height: 900 },
    coordinateMapping: {
      gameplayOrigin: { x: 600, y: 450 },
      worldOrigin: { x: 11, y: 2, z: -7 },
      gameXWorldAxis: { x: 1, y: 0, z: 0 },
      gameYWorldAxis: { x: 0, y: 0, z: -1 },
      worldUnitsPerGameplayUnit: 0.05,
      north: 'NEGATIVE_GAME_Y',
    },
    cameraBounds: {
      minX: 20,
      maxX: 1180,
      minY: 20,
      maxY: 880,
      defaultFocus: { x: 850, y: 450 },
      overviewFocus: { x: 600, y: 450 },
    },
    groundNavigation: {
      bounds: { width: 1200, height: 900 },
      playableArea: [
        { x: 20, y: 20 }, { x: 1180, y: 20 }, { x: 1180, y: 880 }, { x: 20, y: 880 },
      ],
      obstacles: [],
      gridSize: 20,
    },
    villageDefenseArea: [
      { x: 250, y: 150 }, { x: 1100, y: 150 }, { x: 1100, y: 750 }, { x: 250, y: 750 },
    ],
    rallies: {
      NORTH_RALLY: {
        id: 'NORTH_RALLY', label: 'Alternate North', anchor: { x: 150, y: 50 },
        deploymentZone: zone(150, 90, 55), protectedZone: zone(150, 95, 75),
        localVisionRadius: 132, approachWaypoints: [{ x: 300, y: 150 }, { x: 500, y: 260 }],
        initialObjectiveId: 'WORKSHOP',
      },
      EAST_RALLY: {
        id: 'EAST_RALLY', label: 'Alternate East', anchor: { x: 1150, y: 250 },
        deploymentZone: zone(1120, 250, 55), protectedZone: zone(1100, 250, 75),
        localVisionRadius: 132, approachWaypoints: [{ x: 1030, y: 300 }, { x: 950, y: 400 }],
        initialObjectiveId: 'GRANARY',
      },
      SOUTH_RALLY: {
        id: 'SOUTH_RALLY', label: 'Alternate South', anchor: { x: 850, y: 850 },
        deploymentZone: zone(850, 820, 55), protectedZone: zone(850, 805, 75),
        localVisionRadius: 132, approachWaypoints: [{ x: 760, y: 730 }, { x: 700, y: 620 }],
        initialObjectiveId: 'BARRACKS',
      },
      WEST_RALLY: {
        id: 'WEST_RALLY', label: 'Alternate West', anchor: { x: 50, y: 650 },
        deploymentZone: zone(90, 650, 55), protectedZone: zone(100, 650, 75),
        localVisionRadius: 132, approachWaypoints: [{ x: 250, y: 600 }, { x: 350, y: 500 }],
        initialObjectiveId: 'COMMAND',
      },
    },
    objectives: {
      COMMAND: {
        id: 'COMMAND', label: 'Alternate Command', kind: 'PRIMARY',
        position: { x: 850, y: 450 }, radius: 72, captureSeconds: 10,
      },
      BARRACKS: {
        id: 'BARRACKS', label: 'Alternate Barracks', kind: 'SECONDARY',
        position: { x: 400, y: 230 }, radius: 60, captureSeconds: 8,
      },
      WORKSHOP: {
        id: 'WORKSHOP', label: 'Alternate Workshop', kind: 'SECONDARY',
        position: { x: 870, y: 280 }, radius: 60, captureSeconds: 8,
      },
      GRANARY: {
        id: 'GRANARY', label: 'Alternate Granary', kind: 'SECONDARY',
        position: { x: 420, y: 650 }, radius: 60, captureSeconds: 8,
      },
    },
    defense: {
      garrisonAnchors: {
        commandShield: { x: 950, y: 450 },
        commandArcher: { x: 850, y: 360 },
        barracks: { x: 470, y: 230 },
        workshop: { x: 870, y: 350 },
        granary: { x: 420, y: 580 },
        reserveInfantry: { x: 760, y: 590 },
        reserveSpearman: { x: 810, y: 600 },
      },
      reserveAnchor: { x: 785, y: 595 },
      supplyArea: zone(970, 600, 30),
      reinforcementSpawnPoints: [
        { x: 970, y: 600 }, { x: 958, y: 588 }, { x: 982, y: 588 },
        { x: 958, y: 612 }, { x: 982, y: 612 },
      ],
      commandDefenseAnchor: { x: 850, y: 450 },
    },
  };
  definition.contentHash = computeMapGameplayContentHash(definition);
  return definition;
}

function controlWithSingleAttackerAt(position: { x: number; y: number }): VillageControlState {
  const role = G1_ROLE_DEFINITIONS.infantry;
  const squad: SquadState = {
    squadId: 'blue-alternate-command-capture',
    memberIds: ['blue-alternate-command-capture-member-1'],
    faction: 'BLUE',
    role: 'infantry',
    alive: true,
    hp: role.maxHp,
    maxHp: role.maxHp,
    position: { ...position },
    order: 'IDLE',
    path: [],
    target: null,
    holdAnchor: null,
    rally: { ...position },
    cooldown: 0,
  };
  return {
    tick: 0,
    fixedStepSeconds: 0.05,
    commandPoints: {
      BLUE: { initial: 5, current: 5, max: 10 },
      RED: { initial: 5, current: 5, max: 10 },
    },
    squads: [squad],
  };
}
