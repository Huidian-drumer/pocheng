import { describe, expect, it } from 'vitest';
import { CURRENT_MAP, CURRENT_SCENARIOS } from '../src/game/constants';
import { findPath, isPointInDeploymentZone, isPointOnWall, isPointWalkable } from '../src/game/navigation';

describe('MAP-01 山口要塞 navigation contract', () => {
  it('uses the approved south-to-north spatial hierarchy', () => {
    expect(CURRENT_MAP.name).toBe('山口要塞');
    expect(CURRENT_MAP.strongpoints.map((point) => point.id)).toEqual(['A', 'B', 'C', 'D']);
    expect(CURRENT_MAP.strongpoints.find((point) => point.id === 'A')!.position.y).toBeGreaterThan(CURRENT_MAP.strongpoints.find((point) => point.id === 'C')!.position.y);
    expect(CURRENT_SCENARIOS.attack.cameraHome.y).toBeGreaterThan(500);
    expect(CURRENT_SCENARIOS.defense.cameraHome.y).toBeLessThan(150);
    expect(isPointInDeploymentZone(CURRENT_SCENARIOS.attack, 'player', { x: 600, y: 590 })).toBe(true);
  });

  it('keeps B/C/D linked by a real lateral route', () => {
    const route = CURRENT_MAP.routeHints.find((item) => item.kind === 'lateral' && item.id === 'front-lateral-road');
    expect(route).toBeTruthy();
    const path = findPath(CURRENT_MAP, { x: 355, y: 320 }, { x: 845, y: 325 }, 8, [], { gatePassable: false, breachedSegmentIds: [] });
    expect(path.length).toBeGreaterThan(0);
  });

  it('lets a deployed attacker reach the southern edge of A without crossing the central outcrop', () => {
    const path = findPath(CURRENT_MAP, { x: 600, y: 590 }, { x: 600, y: 482 }, 13, [], { gatePassable: false, breachedSegmentIds: [] });
    expect(path.length).toBeGreaterThan(0);
  });

  it('changes ground navigation when the gate opens', () => {
    const closed = findPath(CURRENT_MAP, { x: 600, y: 245 }, { x: 600, y: 120 }, 10, [], { gatePassable: false, breachedSegmentIds: [] });
    const open = findPath(CURRENT_MAP, { x: 600, y: 245 }, { x: 600, y: 120 }, 10, [], { gatePassable: true, breachedSegmentIds: [] });
    expect(closed).toHaveLength(0);
    expect(open.length).toBeGreaterThan(0);
  });

  it('turns a destroyed configured wall segment into a real breach', () => {
    const intact = findPath(CURRENT_MAP, { x: 400, y: 235 }, { x: 400, y: 145 }, 8, [], { gatePassable: false, breachedSegmentIds: [] });
    const breached = findPath(CURRENT_MAP, { x: 400, y: 235 }, { x: 400, y: 145 }, 8, [], { gatePassable: false, breachedSegmentIds: ['west-breach'] });
    expect(intact).toHaveLength(0);
    expect(breached.length).toBeGreaterThan(0);
  });

  it('models a continuous wall layer independently from ground', () => {
    expect(isPointOnWall(CURRENT_MAP, { x: 300, y: 188 })).toBe(true);
    expect(isPointWalkable(CURRENT_MAP, { x: 600, y: 188 }, 0, [], { gatePassable: false, breachedSegmentIds: [] }, 'ground')).toBe(false);
    const wallPath = findPath(CURRENT_MAP, { x: 260, y: 188 }, { x: 930, y: 188 }, 1, [], { gatePassable: false, breachedSegmentIds: [] }, 'wall');
    expect(wallPath.length).toBeGreaterThan(0);
  });
});
