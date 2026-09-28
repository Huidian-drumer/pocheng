import { describe, expect, it } from 'vitest';
import fixtureSource from '../src/game/g1/VillageControlFixture?raw';
import navigationSource from '../src/game/g1/groundNavigation?raw';
import roleSource from '../src/game/g1/roleDefinitions?raw';
import typesSource from '../src/game/g1/types?raw';
import {
  createVillageControlState,
  VILLAGE_CONTROL_FIXTURE,
} from '../src/game/g1/VillageControlFixture';
import { findGroundPath, isGroundPointWalkable } from '../src/game/g1/groundNavigation';
import {
  DEV_BALANCE_PLACEHOLDER,
  G1_ACTIVE_ROLES,
  G1_ROLE_DEFINITIONS,
} from '../src/game/g1/roleDefinitions';

describe('G1 role and VillageControlFixture model', () => {
  it('loads exactly the four approved roles with the required placeholder fields', () => {
    expect(G1_ACTIVE_ROLES).toEqual(['infantry', 'spearman', 'archer', 'shield']);
    expect(Object.keys(G1_ROLE_DEFINITIONS).sort()).toEqual([...G1_ACTIVE_ROLES].sort());

    for (const role of G1_ACTIVE_ROLES) {
      const definition = G1_ROLE_DEFINITIONS[role];
      expect(definition.role).toBe(role);
      expect(definition.label.length).toBeGreaterThan(0);
      expect(definition.maxHp).toBeGreaterThan(0);
      expect(definition.maxMembers).toBeGreaterThan(0);
      expect(definition.moveSpeed).toBeGreaterThan(0);
      expect(definition.attackRange).toBeGreaterThan(0);
      expect(definition.attackInterval).toBeGreaterThan(0);
      expect(definition.baseDamage).toBeGreaterThan(0);
      expect(definition.radius).toBeGreaterThan(0);
      expect(definition.targetClass).toBe('GROUND_SQUAD');
      expect(definition.movementClass).toBe('GROUND');
      expect(definition.balanceStatus).toBe(DEV_BALANCE_PLACEHOLDER);
    }
  });

  it('starts BLUE and RED with the same 5/10 command-point configuration', () => {
    const state = createVillageControlState();
    expect(VILLAGE_CONTROL_FIXTURE.commandPointConfig.BLUE).toEqual({ initial: 5, max: 10 });
    expect(VILLAGE_CONTROL_FIXTURE.commandPointConfig.RED).toEqual({ initial: 5, max: 10 });
    expect(state.commandPoints.BLUE).toEqual({ initial: 5, current: 5, max: 10 });
    expect(state.commandPoints.RED).toEqual(state.commandPoints.BLUE);
  });

  it('finds a normal ground route between the opposing formations', () => {
    const blue = VILLAGE_CONTROL_FIXTURE.initialSquads.find((squad) => squad.faction === 'BLUE');
    const red = VILLAGE_CONTROL_FIXTURE.initialSquads.find((squad) => squad.faction === 'RED');
    expect(blue).toBeDefined();
    expect(red).toBeDefined();

    const path = findGroundPath(
      VILLAGE_CONTROL_FIXTURE.map,
      blue!.position,
      red!.position,
      G1_ROLE_DEFINITIONS[blue!.role].radius,
    );
    expect(path.length).toBeGreaterThan(0);
    expect(path.at(-1)).toEqual(red!.position);
  });

  it('keeps the sealed pocket valid as terrain but unreachable by ground path', () => {
    const start = VILLAGE_CONTROL_FIXTURE.initialSquads[0].position;
    const pocket = VILLAGE_CONTROL_FIXTURE.unreachablePocket;
    const clearance = G1_ROLE_DEFINITIONS.infantry.radius;
    expect(isGroundPointWalkable(VILLAGE_CONTROL_FIXTURE.map, pocket, clearance)).toBe(true);
    expect(findGroundPath(VILLAGE_CONTROL_FIXTURE.map, start, pocket, clearance)).toEqual([]);
  });

  it('creates deeply independent mutable runtime states from the fixture', () => {
    const first = createVillageControlState();
    const second = createVillageControlState();
    const originalX = VILLAGE_CONTROL_FIXTURE.initialSquads[0].position.x;
    const originalMemberCount = VILLAGE_CONTROL_FIXTURE.initialSquads[0].memberIds.length;

    first.commandPoints.BLUE.current = 0;
    first.squads[0].position.x += 100;
    first.squads[0].memberIds.push('mutation-probe');
    first.squads[0].path.push({ x: 1, y: 1 });
    first.squads[0].target = { kind: 'SQUAD', squadId: first.squads[4].squadId };
    first.squads[0].holdAnchor = { x: 2, y: 2 };
    first.squads[0].rally.x += 10;

    expect(second.commandPoints.BLUE.current).toBe(5);
    expect(second.squads[0].position.x).toBe(originalX);
    expect(second.squads[0].memberIds).toHaveLength(originalMemberCount);
    expect(second.squads[0].path).toEqual([]);
    expect(second.squads[0].target).toBeNull();
    expect(second.squads[0].holdAnchor).toBeNull();
    expect(second.squads[0].rally).toEqual(VILLAGE_CONTROL_FIXTURE.initialSquads[0].rally);
    expect(VILLAGE_CONTROL_FIXTURE.initialSquads[0].position.x).toBe(originalX);
    expect(VILLAGE_CONTROL_FIXTURE.initialSquads[0].memberIds).toHaveLength(originalMemberCount);
  });

  it('has no Future Siege module or objective dependency in the G1 model sources', () => {
    const sources = [fixtureSource, navigationSource, roleSource, typesSource].join('\n');
    const imports = [...sources.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);

    expect(imports.every((specifier) => specifier.startsWith('./'))).toBe(true);
    expect(sources).not.toMatch(/\b(?:Gate|Wall|WallLayer|Ladder|Breach|Gatehouse)\b/i);
    expect(sources).not.toMatch(/\bstrongpoints?\b/i);
    expect(sources).not.toMatch(/['"](?:A|B|C|D)['"]/);
    expect(sources).not.toMatch(/(?:Mountain\s*Pass|map01MountainPass|map01Scenarios)/i);
  });
});
