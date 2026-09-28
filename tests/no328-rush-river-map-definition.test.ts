import { describe, expect, it } from 'vitest';
import { findGroundPath, isGroundPointWalkable } from '../src/game/g1/groundNavigation';
import { G1_ACTIVE_ROLES, G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import {
  FRONTIER_VILLAGE_MAP,
  NO328_RUSH_RIVER_LAYOUT_ID,
  NO328_RUSH_RIVER_MAP,
  OBJECTIVE_IDS,
  RALLY_IDS,
  getMapGameplayDefinition,
} from '../src/game/g2/FrontierVillageMap';
import {
  canonicalizeMapGameplayDefinition,
  computeMapGameplayContentHash,
} from '../src/game/g2/MapGameplayDefinition';
import {
  G3_DEFAULT_NORTH_WEST_CONFIG,
  G3_FORMAL_RALLY_CONFIGS,
} from '../src/game/g3/G3DefenseConfig';
import { createG3DefenseFixture, validateG3FixtureAnchors } from '../src/game/g3/G3DefenseFixture';
import { DeploymentBattleSession } from '../src/game/g4/DeploymentBattleSession';

describe('NO328 Rush_River canonical MapGameplayDefinition', () => {
  it('registers the one canonical layout with an exact coordinate and hash handshake', () => {
    expect(getMapGameplayDefinition(NO328_RUSH_RIVER_LAYOUT_ID)).toBe(NO328_RUSH_RIVER_MAP);
    expect(NO328_RUSH_RIVER_MAP).toMatchObject({
      schemaVersion: 1,
      mapId: 'MAP01_FRONTIER_VILLAGE',
      layoutId: 'NO328_RUSH_RIVER_V1',
      layoutVersion: '1.0.0',
      world: { width: 1300, height: 1100 },
      coordinateMapping: {
        gameplayOrigin: { x: 0, y: 0 },
        worldOrigin: { x: -88.13, y: 0, z: 28 },
        gameXWorldAxis: { x: 1, y: 0, z: 0 },
        gameYWorldAxis: { x: 0, y: 0, z: -1 },
        worldUnitsPerGameplayUnit: 0.1,
      },
      cameraBounds: {
        minX: 61.3,
        maxX: 1241.3,
        minY: 50,
        maxY: 1050,
      },
    });
    expect(NO328_RUSH_RIVER_MAP.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(NO328_RUSH_RIVER_MAP.contentHash).toBe(
      computeMapGameplayContentHash(NO328_RUSH_RIVER_MAP),
    );
    expect(canonicalizeMapGameplayDefinition(NO328_RUSH_RIVER_MAP)).not.toContain('contentHash');
  });

  it('keeps all four Rally directions connected to every public objective', () => {
    for (const rallyId of RALLY_IDS) {
      const start = NO328_RUSH_RIVER_MAP.rallies[rallyId].deploymentZone.center;
      expect(isGroundPointWalkable(NO328_RUSH_RIVER_MAP.groundNavigation, start, 13), rallyId).toBe(true);
      for (const objectiveId of OBJECTIVE_IDS) {
        const path = findGroundPath(
          NO328_RUSH_RIVER_MAP.groundNavigation,
          start,
          NO328_RUSH_RIVER_MAP.objectives[objectiveId].position,
          13,
        );
        expect(path.length, `${rallyId} -> ${objectiveId}`).toBeGreaterThan(0);
      }
    }

    for (const config of G3_FORMAL_RALLY_CONFIGS) {
      const fixture = createG3DefenseFixture(config, {}, { mapDefinition: NO328_RUSH_RIVER_MAP });
      const attackers = fixture.controlFixture.initialSquads.filter((squad) => squad.faction === 'BLUE');
      expect(attackers, `${config.primaryRally}/${config.secondaryRally}`).toHaveLength(6);
      for (const squad of attackers) {
        expect(isGroundPointWalkable(
          NO328_RUSH_RIVER_MAP.groundNavigation,
          squad.position,
          G1_ROLE_DEFINITIONS[squad.role].radius,
        ), `${config.primaryRally}/${config.secondaryRally}/${squad.squadId}`).toBe(true);
      }
    }
  }, 20_000);

  it('keeps all four audited bridge mouths open while water remains blocked', () => {
    const bridgeCrossings = [
      [{ x: 280, y: 545 }, { x: 420, y: 545 }],
      [{ x: 780, y: 350 }, { x: 920, y: 350 }],
      [{ x: 780, y: 755 }, { x: 920, y: 755 }],
      [{ x: 1050, y: 880 }, { x: 1050, y: 1020 }],
    ] as const;
    for (const [from, to] of bridgeCrossings) {
      expect(findGroundPath(NO328_RUSH_RIVER_MAP.groundNavigation, from, to, 13).length)
        .toBeGreaterThan(0);
    }
    expect(isGroundPointWalkable(NO328_RUSH_RIVER_MAP.groundNavigation, { x: 650, y: 50 }, 0))
      .toBe(false);
  });

  it('includes audited scene blockers without covering objectives or deployment zones', () => {
    const sceneObstaclePrefixes = [
      'building-point-',
      'tower-',
      'structure-',
      'outer-wall-',
      'rock-',
    ] as const;
    const obstacles = NO328_RUSH_RIVER_MAP.groundNavigation.obstacles;
    for (const prefix of sceneObstaclePrefixes) {
      expect(obstacles.some((obstacle) => obstacle.id.startsWith(prefix)), prefix).toBe(true);
    }

    const blockingSceneGeometry = obstacles.filter((obstacle) =>
      sceneObstaclePrefixes.some((prefix) => obstacle.id.startsWith(prefix)));
    for (const obstacle of blockingSceneGeometry) {
      for (const objectiveId of OBJECTIVE_IDS) {
        const objective = NO328_RUSH_RIVER_MAP.objectives[objectiveId];
        expect(
          polygonIntersectsCircle(obstacle.points, objective.position, objective.radius),
          `${obstacle.id} overlaps ${objectiveId} capture zone`,
        ).toBe(false);
      }
      for (const rallyId of RALLY_IDS) {
        const deployment = NO328_RUSH_RIVER_MAP.rallies[rallyId].deploymentZone;
        expect(
          polygonIntersectsCircle(obstacle.points, deployment.center, deployment.radius),
          `${obstacle.id} overlaps ${rallyId} deployment zone`,
        ).toBe(false);
      }
    }
  });

  it('provides valid standing positions for objectives, garrisons, reserve and reinforcements', () => {
    for (const objectiveId of OBJECTIVE_IDS) {
      const objective = NO328_RUSH_RIVER_MAP.objectives[objectiveId];
      for (const role of G1_ACTIVE_ROLES) {
        expect(isGroundPointWalkable(
          NO328_RUSH_RIVER_MAP.groundNavigation,
          objective.position,
          G1_ROLE_DEFINITIONS[role].radius,
        ), `${objectiveId}/${role}`).toBe(true);
      }
      const standingRadius = objective.radius * 0.7;
      const validStandingPositions = Array.from({ length: 8 }, (_, index) => {
        const angle = index * Math.PI / 4;
        return {
          x: objective.position.x + Math.cos(angle) * standingRadius,
          y: objective.position.y + Math.sin(angle) * standingRadius,
        };
      }).filter((point) => isGroundPointWalkable(
        NO328_RUSH_RIVER_MAP.groundNavigation,
        point,
        13,
      ));
      expect(validStandingPositions.length, `${objectiveId} valid capture stances`).toBeGreaterThanOrEqual(4);
    }
    expect(validateG3FixtureAnchors(NO328_RUSH_RIVER_MAP)).toBe(true);
    expect(() => createG3DefenseFixture(
      G3_DEFAULT_NORTH_WEST_CONFIG,
      {},
      { mapDefinition: NO328_RUSH_RIVER_MAP, deferAttackerDeployment: true },
    )).not.toThrow();
  });

  it('selects NO328 only when requested and leaves the legacy default untouched', () => {
    const legacy = new DeploymentBattleSession({ aiEnabled: false });
    const no328 = new DeploymentBattleSession({ aiEnabled: false, mapDefinition: NO328_RUSH_RIVER_MAP });
    expect(legacy.getSnapshot().runtime.layoutId).toBe(FRONTIER_VILLAGE_MAP.layoutId);
    expect(legacy.getSnapshot().runtime.layoutId).toBe('CENTRAL_VILLAGE_FOUR_RALLY_DECISION');
    expect(no328.getSnapshot().runtime.layoutId).toBe(NO328_RUSH_RIVER_LAYOUT_ID);
    expect(FRONTIER_VILLAGE_MAP.world).toEqual({ width: 1500, height: 1080 });
  });
});

function polygonIntersectsCircle(
  polygon: readonly { x: number; y: number }[],
  center: { x: number; y: number },
  radius: number,
): boolean {
  if (pointInPolygonForTest(center, polygon)) return true;
  for (let index = 0; index < polygon.length; index += 1) {
    if (distanceToSegment(
      center,
      polygon[index],
      polygon[(index + 1) % polygon.length],
    ) <= radius) return true;
  }
  return false;
}

function pointInPolygonForTest(
  point: { x: number; y: number },
  polygon: readonly { x: number; y: number }[],
): boolean {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const current = polygon[index];
    const prior = polygon[previous];
    if ((current.y > point.y) !== (prior.y > point.y)
      && point.x < ((prior.x - current.x) * (point.y - current.y))
        / (prior.y - current.y || Number.EPSILON) + current.x) inside = !inside;
  }
  return inside;
}

function distanceToSegment(
  point: { x: number; y: number },
  start: { x: number; y: number },
  end: { x: number; y: number },
): number {
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  const lengthSquared = deltaX * deltaX + deltaY * deltaY;
  const ratio = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1,
    ((point.x - start.x) * deltaX + (point.y - start.y) * deltaY) / lengthSquared));
  return Math.hypot(
    point.x - (start.x + deltaX * ratio),
    point.y - (start.y + deltaY * ratio),
  );
}
