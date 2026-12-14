import { describe, expect, it } from 'vitest';
import sideAssaultConfigJson from '../config/rules/NO328_SIDE_ASSAULT_DEV_CONFIG_S0.json';
import { findGroundPath, hasGroundLineOfSight, isGroundPointWalkable } from '../src/game/g1/groundNavigation';
import { G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import { NO328_BREAKTHROUGH_B0 } from '../src/game/breakthrough/BreakthroughB0Config';
import {
  SIDE_ASSAULT_BUNDLE_ID,
  SIDE_ASSAULT_RULES_BUILD_HASH,
  SIDE_ASSAULT_RULES_BUILD_ID,
} from '../src/game/side-assault/SideAssaultBuildIdentity';
import { NO328_SIDE_ASSAULT_S0 } from '../src/game/side-assault/SideAssaultConfig';
import { NO328_SIDE_ASSAULT_MAP } from '../src/game/side-assault/SideAssaultMap';
import {
  SIDE_ASSAULT_FIXED_STEP_SECONDS,
  SIDE_ASSAULT_MAP_LAYOUT_VERSION,
  SIDE_ASSAULT_MODE_ID,
} from '../src/game/side-assault/types';

describe('NO328 Side Assault S0 authority', () => {
  it('uses a separate identity while explicitly reusing reviewed B0 values', () => {
    expect(NO328_SIDE_ASSAULT_S0).toEqual(sideAssaultConfigJson);
    expect(NO328_SIDE_ASSAULT_S0).toMatchObject({
      configId: 'NO328_SIDE_ASSAULT_DEV_CONFIG_S0',
      configVersion: '1.0.0',
      sourceConfigId: NO328_BREAKTHROUGH_B0.configId,
      fixedStepSeconds: 0.05,
      preparationSeconds: NO328_BREAKTHROUGH_B0.preparationSeconds,
      combatSeconds: NO328_BREAKTHROUGH_B0.combatSeconds,
      ordinaryDamageMultiplier: NO328_BREAKTHROUGH_B0.ordinaryDamageMultiplier,
      pursuit: {
        maxTicks: NO328_BREAKTHROUGH_B0.pursuit.maxTicks,
        maxDistanceFromOrigin: NO328_BREAKTHROUGH_B0.pursuit.maxDistanceFromOrigin,
      },
      tower: {
        maxHp: NO328_BREAKTHROUGH_B0.tower.maxHp,
        baseDamage: NO328_BREAKTHROUGH_B0.tower.baseDamage,
        resolvedDamage: NO328_BREAKTHROUGH_B0.tower.resolvedDamage,
        attackIntervalTicks: NO328_BREAKTHROUGH_B0.tower.attackIntervalTicks,
        range: NO328_BREAKTHROUGH_B0.tower.range,
        projectileFlightTicks: NO328_BREAKTHROUGH_B0.tower.projectileFlightTicks,
      },
      core: NO328_BREAKTHROUGH_B0.core,
    });
    expect(SIDE_ASSAULT_FIXED_STEP_SECONDS).toBe(0.05);
    expect(SIDE_ASSAULT_RULES_BUILD_ID).toBe('NO328_SIDE_ASSAULT_RULES_BUILD_2026_10_08_V1');
    expect(SIDE_ASSAULT_RULES_BUILD_HASH).toBe('sha256:8938ac089f28e109c2d866a335ceb8c5c5ef09f951027565fd95dd6050399ca7');
    expect(SIDE_ASSAULT_BUNDLE_ID).toBe('no328-side-assault-gameplay-host');
  });
});

describe('NO328 Side Assault one-sided route map', () => {
  it('places adjacent exits in one attacker compound opposite the defender core', () => {
    const binding = NO328_SIDE_ASSAULT_MAP.binding;
    expect(binding.modeId).toBe(SIDE_ASSAULT_MODE_ID);
    expect(binding.layoutId).toBe(SIDE_ASSAULT_MODE_ID);
    expect(binding.mapLayoutVersion).toBe(SIDE_ASSAULT_MAP_LAYOUT_VERSION);
    expect(binding.contentHash).toBe('sha256:4f2c79db18cb0cb52c01b81a251a3b30eca082028293d1de1ab09b3e64e804f5');
    expect(binding.navigationSource.obstaclePolicy).toBe('REPLACE_WITH_ADDITIONS');
    expect(binding.cameraBounds.defaultFocus).toEqual({ x: 650, y: 550 });
    expect(binding.sortieCamps.MAIN.center.x).toBeLessThan(250);
    expect(binding.sortieCamps.FLANK.center.x).toBeLessThan(250);
    expect(distance(binding.sortieCamps.MAIN.center, binding.sortieCamps.FLANK.center)).toBeLessThan(150);
    expect(binding.structures.CORE_01.center.x).toBeGreaterThan(1_000);
    expect(binding.structures.CORE_01.center.x - binding.sortieCamps.MAIN.center.x).toBeGreaterThan(900);
    expect(binding.routes.MAIN.label).toBe('主路突击');
    expect(binding.routes.FLANK.label).toBe('侧路迂回');
    expect('deploymentZones' in binding).toBe(false);
  });

  it('keeps long main/flank prefixes distinct and exposes both directed cross connectors', () => {
    const { routes, crossConnectors } = NO328_SIDE_ASSAULT_MAP.binding;
    const mainMid = routes.MAIN.stages.find((stage) => stage.id === 'MAIN_UPPER_MID')!;
    const flankMid = routes.FLANK.stages.find((stage) => stage.id === 'FLANK_LOWER_MID')!;
    expect(mainMid.anchor.x).toBe(flankMid.anchor.x);
    expect(flankMid.anchor.y - mainMid.anchor.y).toBeGreaterThan(300);
    expect(routes.MAIN.connectors.length).toBe(routes.MAIN.stages.length - 1);
    expect(routes.FLANK.connectors.length).toBe(routes.FLANK.stages.length - 1);
    expect(crossConnectors.map((connector) =>
      `${connector.fromRouteId}->${connector.toRouteId}`).sort()).toEqual(['FLANK->MAIN', 'MAIN->FLANK']);
    expect(crossConnectors.every((connector) => connector.waypoints.length >= 4)).toBe(true);
  });

  it('keeps camps, route chains, structure frontage and self-LOS legal for the largest role', () => {
    const { binding, navigation } = NO328_SIDE_ASSAULT_MAP;
    const clearance = G1_ROLE_DEFINITIONS.shield.radius;
    for (const camp of Object.values(binding.sortieCamps)) {
      for (const slot of camp.sortieSlots) expect(isGroundPointWalkable(navigation, slot, clearance)).toBe(true);
    }
    for (const route of Object.values(binding.routes)) {
      for (const connector of route.connectors) {
        const from = route.stages.find((stage) => stage.id === connector.fromStageId)!;
        const to = route.stages.find((stage) => stage.id === connector.toStageId)!;
        const chain = [from.anchor, ...connector.waypoints, to.anchor];
        for (let index = 0; index < chain.length - 1; index += 1) {
          expect(findGroundPath(navigation, chain[index], chain[index + 1], clearance).length, connector.id)
            .toBeGreaterThan(0);
        }
      }
    }
    for (const structure of Object.values(binding.structures)) {
      for (const station of structure.attackStations) {
        expect(isGroundPointWalkable(navigation, station, clearance), `${structure.id}:${JSON.stringify(station)}`)
          .toBe(true);
        const target = closestBoundaryPoint(station, structure.footprint);
        expect(hasGroundLineOfSight(navigation, station, target, 0), `${structure.id}:${JSON.stringify(station)}`)
          .toBe(true);
      }
    }
  });
});

function distance(left: { x: number; y: number }, right: { x: number; y: number }): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function closestBoundaryPoint(
  point: { x: number; y: number },
  polygon: readonly Readonly<{ x: number; y: number }>[],
): { x: number; y: number } {
  let result = { ...polygon[0] };
  let minimum = Infinity;
  for (let index = 0; index < polygon.length; index += 1) {
    const start = polygon[index];
    const end = polygon[(index + 1) % polygon.length];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const ratio = Math.max(0, Math.min(1,
      ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy)));
    const candidate = { x: start.x + ratio * dx, y: start.y + ratio * dy };
    const candidateDistance = distance(point, candidate);
    if (candidateDistance < minimum) {
      minimum = candidateDistance;
      result = candidate;
    }
  }
  return result;
}
