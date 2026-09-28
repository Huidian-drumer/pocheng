import { describe, expect, it } from 'vitest';
import {
  findGroundPath,
  hasGroundLineOfSight,
  isGroundPointWalkable,
} from '../src/game/g1/groundNavigation';
import { G1_ACTIVE_ROLES, G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import type {
  ControlFaction,
  GameplayRole,
  Point,
  SquadOrderKind,
  SquadState,
  VillageControlState,
} from '../src/game/g1/types';
import {
  createFrontierVillageHalf,
  mapOrientationSignature,
  validateDefenderInitialPlacement,
  validateRallyDeployment,
} from '../src/game/g2/FrontierVillageHalf';
import {
  FRONTIER_VILLAGE_MAP,
  OBJECTIVE_IDS,
  RALLY_IDS,
  getRallyPairPolicy,
  measureInfantryRoute,
  pathDistance,
} from '../src/game/g2/FrontierVillageMap';
import { FrontierVillageSimulation } from '../src/game/g2/FrontierVillageSimulation';
import { ObjectiveCaptureSystem } from '../src/game/g2/ObjectiveCaptureSystem';
import { createObjectiveObservation } from '../src/game/g2/ObjectiveObservation';
import type {
  FrontierVillageHalfConfig,
  FrontierVillageSnapshot,
  ObjectiveId,
  ObjectiveState,
  RallyId,
} from '../src/game/g2/types';

const STEP = 0.05;
const BLUE_ATTACK: FrontierVillageHalfConfig = {
  attackerFaction: 'BLUE',
  defenderFaction: 'RED',
  primaryRally: 'NORTH_RALLY',
  secondaryRally: 'WEST_RALLY',
};

const SECONDARY_IDS = ['BARRACKS', 'WORKSHOP', 'GRANARY'] as const;

function makeSquad(
  squadId: string,
  faction: ControlFaction,
  position: Point,
  options: {
    role?: GameplayRole;
    alive?: boolean;
    order?: SquadOrderKind;
  } = {},
): SquadState {
  const role = options.role ?? 'infantry';
  const definition = G1_ROLE_DEFINITIONS[role] ?? G1_ROLE_DEFINITIONS.infantry;
  const alive = options.alive ?? true;
  return {
    squadId,
    memberIds: [`${squadId}-member-1`],
    faction,
    role,
    alive,
    hp: alive ? definition.maxHp : 0,
    maxHp: definition.maxHp,
    position: { ...position },
    order: options.order ?? (alive ? 'IDLE' : 'DEAD'),
    path: [],
    target: null,
    holdAnchor: null,
    rally: { ...position },
    cooldown: 0,
  };
}

function controlState(squads: readonly SquadState[]): VillageControlState {
  return {
    tick: 0,
    fixedStepSeconds: STEP,
    commandPoints: {
      BLUE: { initial: 5, current: 5, max: 10 },
      RED: { initial: 5, current: 5, max: 10 },
    },
    squads: squads.map((squad) => structuredClone(squad)),
  };
}

function stepCapture(
  capture: ObjectiveCaptureSystem,
  state: VillageControlState,
  seconds: number,
): void {
  const count = Math.round(seconds / STEP);
  expect(count * STEP).toBeCloseTo(seconds, 8);
  for (let index = 0; index < count; index += 1) {
    state.tick += 1;
    capture.step(state, STEP);
  }
}

function objective(capture: ObjectiveCaptureSystem, id: ObjectiveId): ObjectiveState {
  const state = capture.getStates().find((candidate) => candidate.id === id);
  if (!state) throw new Error(`Missing objective ${id}`);
  return state;
}

function atObjective(
  id: ObjectiveId,
  faction: ControlFaction,
  suffix: string,
  options?: Parameters<typeof makeSquad>[3],
): SquadState {
  return makeSquad(
    `${faction.toLowerCase()}-${id.toLowerCase()}-${suffix}`,
    faction,
    FRONTIER_VILLAGE_MAP.objectives[id].position,
    options,
  );
}

function minimumRallyToSecondary(rallyId: RallyId): { id: ObjectiveId; seconds: number } {
  return SECONDARY_IDS
    .map((id) => ({
      id,
      seconds: measureInfantryRoute(
        FRONTIER_VILLAGE_MAP.rallies[rallyId].deploymentZone.center,
        FRONTIER_VILLAGE_MAP.objectives[id].position,
      ).seconds,
    }))
    .sort((left, right) => left.seconds - right.seconds)[0];
}

describe('G2 central village topology and Rally policy', () => {
  it('defines four stable, uniquely positioned Rally anchors around one central village', () => {
    expect(RALLY_IDS).toEqual(['NORTH_RALLY', 'EAST_RALLY', 'SOUTH_RALLY', 'WEST_RALLY']);
    const anchors = RALLY_IDS.map((id) => FRONTIER_VILLAGE_MAP.rallies[id].anchor);
    expect(new Set(anchors.map((point) => `${point.x},${point.y}`)).size).toBe(4);
    expect(anchors[0].y).toBeLessThan(FRONTIER_VILLAGE_MAP.objectives.COMMAND.position.y);
    expect(anchors[1].x).toBeGreaterThan(FRONTIER_VILLAGE_MAP.objectives.COMMAND.position.x);
    expect(anchors[2].y).toBeGreaterThan(FRONTIER_VILLAGE_MAP.objectives.COMMAND.position.y);
    expect(anchors[3].x).toBeLessThan(FRONTIER_VILLAGE_MAP.objectives.COMMAND.position.x);
  });

  it('requires different Primary and Secondary Rallies', () => {
    expect(() => createFrontierVillageHalf({
      ...BLUE_ATTACK,
      secondaryRally: 'NORTH_RALLY',
    })).toThrow(/different/i);
  });

  it('activates exactly one Primary and one Secondary and keeps two Rallies inactive', () => {
    const half = createFrontierVillageHalf(BLUE_ATTACK);
    expect(half.rallies.filter((rally) => rally.active)).toHaveLength(2);
    expect(half.rallies.find((rally) => rally.id === 'NORTH_RALLY')?.identity).toBe('PRIMARY_RALLY');
    expect(half.rallies.find((rally) => rally.id === 'WEST_RALLY')?.identity).toBe('SECONDARY_RALLY');
    expect(half.rallies.filter((rally) => rally.identity === 'INACTIVE_RALLY')).toHaveLength(2);
  });

  it('accepts all four legal roles at the Primary Rally without special penalties', () => {
    for (const role of G1_ACTIVE_ROLES) {
      expect(validateRallyDeployment(BLUE_ATTACK, {
        squadId: `primary-${role}`,
        faction: 'BLUE',
        role,
        rallyId: 'NORTH_RALLY',
      })).toMatchObject({ accepted: true, reasonCode: 'OK', rallyIdentity: 'PRIMARY_RALLY' });
    }
  });

  it('accepts all four legal roles at the Secondary Rally under the same G2 rules', () => {
    for (const role of G1_ACTIVE_ROLES) {
      expect(validateRallyDeployment(BLUE_ATTACK, {
        squadId: `secondary-${role}`,
        faction: 'BLUE',
        role,
        rallyId: 'WEST_RALLY',
      })).toMatchObject({ accepted: true, reasonCode: 'OK', rallyIdentity: 'SECONDARY_RALLY' });
    }
  });

  it('rejects deployment from inactive Rallies and outside an active deployment zone', () => {
    expect(validateRallyDeployment(BLUE_ATTACK, {
      squadId: 'inactive', faction: 'BLUE', role: 'infantry', rallyId: 'EAST_RALLY',
    })).toMatchObject({ accepted: false, reasonCode: 'INACTIVE_RALLY' });
    expect(validateRallyDeployment(BLUE_ATTACK, {
      squadId: 'outside', faction: 'BLUE', role: 'infantry', rallyId: 'NORTH_RALLY', position: { x: 700, y: 90 },
    })).toMatchObject({ accepted: false, reasonCode: 'OUTSIDE_DEPLOYMENT_ZONE' });
  });

  it('does not spawn rejected deployments or deduct either faction command points', () => {
    const runtime = new FrontierVillageSimulation(BLUE_ATTACK, {
      attackerDeployments: [
        { squadId: 'inactive', faction: 'BLUE', role: 'infantry', rallyId: 'EAST_RALLY' },
        {
          squadId: 'outside',
          faction: 'BLUE',
          role: 'archer',
          rallyId: 'NORTH_RALLY',
          position: { x: 700, y: 90 },
        },
        { squadId: 'wrong-faction', faction: 'RED', role: 'shield', rallyId: 'WEST_RALLY' },
      ],
      defenderPlacements: [],
    });
    const snapshot = runtime.getSnapshot();
    expect(snapshot.control.squads).toHaveLength(0);
    expect(snapshot.control.commandPoints.BLUE.current).toBe(5);
    expect(snapshot.control.commandPoints.RED.current).toBe(5);
    expect(runtime.getHalfDefinition().deploymentDecisions.every((decision) => !decision.accepted)).toBe(true);
  });

  it('rejects defender placement in every Rally protection buffer', () => {
    for (const rallyId of RALLY_IDS) {
      expect(validateDefenderInitialPlacement(BLUE_ATTACK, {
        squadId: `red-${rallyId}`,
        faction: 'RED',
        role: 'shield',
        position: FRONTIER_VILLAGE_MAP.rallies[rallyId].protectedZone.center,
      })).toMatchObject({ accepted: false, reasonCode: 'RALLY_PROTECTED_ZONE' });
    }
  });

  it('accepts all adjacent Rally pairs as approved configurations', () => {
    const adjacent: readonly [RallyId, RallyId][] = [
      ['NORTH_RALLY', 'EAST_RALLY'],
      ['EAST_RALLY', 'SOUTH_RALLY'],
      ['SOUTH_RALLY', 'WEST_RALLY'],
      ['WEST_RALLY', 'NORTH_RALLY'],
    ];
    for (const [primaryRally, secondaryRally] of adjacent) {
      expect(getRallyPairPolicy(primaryRally, secondaryRally)).toBe('ADJACENT_APPROVED');
      expect(createFrontierVillageHalf({ ...BLUE_ATTACK, primaryRally, secondaryRally }).pairPolicy)
        .toBe('ADJACENT_APPROVED');
    }
  });

  it('initializes opposite Rally pairs but marks them product-decision-required', () => {
    const opposite: readonly [RallyId, RallyId][] = [
      ['NORTH_RALLY', 'SOUTH_RALLY'],
      ['SOUTH_RALLY', 'NORTH_RALLY'],
      ['EAST_RALLY', 'WEST_RALLY'],
      ['WEST_RALLY', 'EAST_RALLY'],
    ];
    for (const [primaryRally, secondaryRally] of opposite) {
      expect(createFrontierVillageHalf({ ...BLUE_ATTACK, primaryRally, secondaryRally }).pairPolicy)
        .toBe('OPPOSITE_PRODUCT_DEFERRED');
    }
  });

  it('keeps world orientation fixed when attacker and defender swap', () => {
    const attack = createFrontierVillageHalf(BLUE_ATTACK);
    const defense = createFrontierVillageHalf({
      attackerFaction: 'RED', defenderFaction: 'BLUE', primaryRally: 'EAST_RALLY', secondaryRally: 'SOUTH_RALLY',
    });
    expect(attack.orientationSignature).toBe(defense.orientationSignature);
    expect(attack.orientationSignature).toBe(mapOrientationSignature());
    expect(FRONTIER_VILLAGE_MAP.orientationKey).toBe('FIXED_WORLD_NORTH');
  });

  it('uses engine-independent world units rather than 1280x720 presentation pixels', () => {
    expect(FRONTIER_VILLAGE_MAP.world).toEqual({ width: 1500, height: 1080 });
    expect(FRONTIER_VILLAGE_MAP.groundNavigation.bounds).toEqual(FRONTIER_VILLAGE_MAP.world);
    expect(FRONTIER_VILLAGE_MAP.world).not.toEqual({ width: 1280, height: 720 });
  });
});

describe('G2 ground navigation measurements', () => {
  it('lets every Rally reach Command and all three Secondary objectives', () => {
    for (const rallyId of RALLY_IDS) {
      const start = FRONTIER_VILLAGE_MAP.rallies[rallyId].deploymentZone.center;
      for (const objectiveId of OBJECTIVE_IDS) {
        const route = measureInfantryRoute(start, FRONTIER_VILLAGE_MAP.objectives[objectiveId].position);
        expect(route.path.length, `${rallyId} -> ${objectiveId}`).toBeGreaterThan(0);
        expect(route.distance, `${rallyId} -> ${objectiveId}`).toBeGreaterThan(0);
      }
    }
  });

  it('keeps all four Rally-to-Command infantry times within 8-12 seconds', () => {
    for (const rallyId of RALLY_IDS) {
      const result = measureInfantryRoute(
        FRONTIER_VILLAGE_MAP.rallies[rallyId].deploymentZone.center,
        FRONTIER_VILLAGE_MAP.objectives.COMMAND.position,
      );
      expect(result.seconds, `${rallyId}: ${result.distance.toFixed(2)}u / ${result.seconds.toFixed(3)}s`)
        .toBeGreaterThanOrEqual(8);
      expect(result.seconds, rallyId).toBeLessThanOrEqual(12);
    }
  });

  it('prevents every Rally from falling back to a direct radial line into Command', () => {
    for (const rallyId of RALLY_IDS) {
      expect(hasGroundLineOfSight(
        FRONTIER_VILLAGE_MAP.groundNavigation,
        FRONTIER_VILLAGE_MAP.rallies[rallyId].deploymentZone.center,
        FRONTIER_VILLAGE_MAP.objectives.COMMAND.position,
        G1_ROLE_DEFINITIONS.infantry.radius,
      ), rallyId).toBe(false);
    }
  });

  it('keeps the longest Rally-to-Command route within 1.25x of the shortest', () => {
    const seconds = RALLY_IDS.map((rallyId) => measureInfantryRoute(
      FRONTIER_VILLAGE_MAP.rallies[rallyId].deploymentZone.center,
      FRONTIER_VILLAGE_MAP.objectives.COMMAND.position,
    ).seconds);
    expect(Math.max(...seconds) / Math.min(...seconds)).toBeLessThanOrEqual(1.25);
  });

  it('keeps each Rally-to-nearest-Secondary infantry route within 3-6 seconds', () => {
    for (const rallyId of RALLY_IDS) {
      const nearest = minimumRallyToSecondary(rallyId);
      expect(nearest.seconds, `${rallyId} -> ${nearest.id}: ${nearest.seconds.toFixed(3)}s`)
        .toBeGreaterThanOrEqual(3);
      expect(nearest.seconds, rallyId).toBeLessThanOrEqual(6);
    }
  });

  it('keeps every Secondary-to-Command infantry route within 3-6 seconds', () => {
    for (const id of SECONDARY_IDS) {
      const result = measureInfantryRoute(
        FRONTIER_VILLAGE_MAP.objectives[id].position,
        FRONTIER_VILLAGE_MAP.objectives.COMMAND.position,
      );
      expect(result.seconds, `${id} -> COMMAND`).toBeGreaterThanOrEqual(3);
      expect(result.seconds, `${id} -> COMMAND`).toBeLessThanOrEqual(6);
    }
  });

  it('keeps every Secondary-to-Secondary transfer within 3-6 seconds', () => {
    for (let left = 0; left < SECONDARY_IDS.length; left += 1) {
      for (let right = left + 1; right < SECONDARY_IDS.length; right += 1) {
        const from = SECONDARY_IDS[left];
        const to = SECONDARY_IDS[right];
        const result = measureInfantryRoute(
          FRONTIER_VILLAGE_MAP.objectives[from].position,
          FRONTIER_VILLAGE_MAP.objectives[to].position,
        );
        expect(result.seconds, `${from} -> ${to}`).toBeGreaterThanOrEqual(3);
        expect(result.seconds, `${from} -> ${to}`).toBeLessThanOrEqual(6);
      }
    }
  });

  it('provides two distinct, legal approach choices from every Rally into the core', () => {
    for (const rallyId of RALLY_IDS) {
      const rally = FRONTIER_VILLAGE_MAP.rallies[rallyId];
      const routes = rally.approachWaypoints.map((approach) => {
        const first = findGroundPath(
          FRONTIER_VILLAGE_MAP.groundNavigation,
          rally.deploymentZone.center,
          approach,
          G1_ROLE_DEFINITIONS.infantry.radius,
        );
        const second = findGroundPath(
          FRONTIER_VILLAGE_MAP.groundNavigation,
          approach,
          FRONTIER_VILLAGE_MAP.objectives.COMMAND.position,
          G1_ROLE_DEFINITIONS.infantry.radius,
        );
        return { approach, first, second };
      });
      expect(routes[0].approach).not.toEqual(routes[1].approach);
      for (const route of routes) {
        expect(route.first.length, `${rallyId} first leg`).toBeGreaterThan(0);
        expect(route.second.length, `${rallyId} second leg`).toBeGreaterThan(0);
        expect(pathDistance(route.first, rally.deploymentZone.center)).toBeGreaterThan(0);
      }
    }
  });

  it('blocks direct line of sight through a building while A* finds a legal detour', () => {
    const from = { x: 515, y: 350 };
    const to = { x: 625, y: 350 };
    expect(isGroundPointWalkable(FRONTIER_VILLAGE_MAP.groundNavigation, from, 12)).toBe(true);
    expect(isGroundPointWalkable(FRONTIER_VILLAGE_MAP.groundNavigation, to, 12)).toBe(true);
    expect(hasGroundLineOfSight(FRONTIER_VILLAGE_MAP.groundNavigation, from, to, 12)).toBe(false);
    expect(findGroundPath(FRONTIER_VILLAGE_MAP.groundNavigation, from, to, 12).length).toBeGreaterThan(1);
  });
});

describe('G2 objective capture authority', () => {
  it('keeps reviewed Capture Zone radii inside the unrepealed product tolerance', () => {
    expect(FRONTIER_VILLAGE_MAP.objectives.COMMAND.radius).toBe(72);
    expect(FRONTIER_VILLAGE_MAP.objectives.COMMAND.radius).toBeGreaterThanOrEqual(68);
    expect(FRONTIER_VILLAGE_MAP.objectives.COMMAND.radius).toBeLessThanOrEqual(92);
    for (const id of SECONDARY_IDS) {
      expect(FRONTIER_VILLAGE_MAP.objectives[id].radius).toBe(60);
      expect(FRONTIER_VILLAGE_MAP.objectives[id].radius).toBeGreaterThanOrEqual(55.25);
      expect(FRONTIER_VILLAGE_MAP.objectives[id].radius).toBeLessThanOrEqual(74.75);
    }
  });

  it('initializes all objectives to the parameterized defender for both half directions', () => {
    const redDefense = new ObjectiveCaptureSystem(BLUE_ATTACK);
    expect(redDefense.getStates().every((state) => state.owner === 'RED')).toBe(true);

    const blueDefense = new ObjectiveCaptureSystem({
      attackerFaction: 'RED', defenderFaction: 'BLUE', primaryRally: 'EAST_RALLY', secondaryRally: 'SOUTH_RALLY',
    });
    expect(blueDefense.getStates().every((state) => state.owner === 'BLUE')).toBe(true);
  });

  it('captures a Secondary in exactly eight seconds with one legal squad', () => {
    const capture = new ObjectiveCaptureSystem(BLUE_ATTACK);
    const state = controlState([atObjective('BARRACKS', 'BLUE', 'solo')]);
    stepCapture(capture, state, 7.95);
    expect(objective(capture, 'BARRACKS')).toMatchObject({ owner: 'RED', status: 'CAPTURING' });
    stepCapture(capture, state, 0.05);
    expect(objective(capture, 'BARRACKS')).toMatchObject({ owner: 'BLUE', status: 'ATTACKER_CONTROLLED' });
  });

  it('does not accelerate capture when multiple friendly squads stack in one zone', () => {
    const solo = new ObjectiveCaptureSystem(BLUE_ATTACK);
    const stacked = new ObjectiveCaptureSystem(BLUE_ATTACK);
    stepCapture(solo, controlState([atObjective('WORKSHOP', 'BLUE', 'solo')]), 4);
    stepCapture(stacked, controlState([
      atObjective('WORKSHOP', 'BLUE', 'one'),
      atObjective('WORKSHOP', 'BLUE', 'two', { role: 'archer' }),
      atObjective('WORKSHOP', 'BLUE', 'three', { role: 'shield' }),
    ]), 4);
    expect(objective(stacked, 'WORKSHOP').progressSeconds)
      .toBeCloseTo(objective(solo, 'WORKSHOP').progressSeconds, 8);
  });

  it('enters CONTESTED immediately and pauses existing progress', () => {
    const capture = new ObjectiveCaptureSystem(BLUE_ATTACK);
    const state = controlState([atObjective('GRANARY', 'BLUE', 'attacker')]);
    stepCapture(capture, state, 2);
    const before = objective(capture, 'GRANARY').progressSeconds;
    state.squads.push(atObjective('GRANARY', 'RED', 'defender'));
    stepCapture(capture, state, STEP);
    expect(objective(capture, 'GRANARY')).toMatchObject({ contested: true, status: 'CONTESTED' });
    expect(objective(capture, 'GRANARY').progressSeconds).toBeCloseTo(before, 8);
  });

  it('recovers abandoned capture progress at 0.5x while the zone is empty', () => {
    const capture = new ObjectiveCaptureSystem(BLUE_ATTACK);
    const state = controlState([atObjective('BARRACKS', 'BLUE', 'attacker')]);
    stepCapture(capture, state, 2);
    state.squads = [];
    stepCapture(capture, state, 2);
    expect(objective(capture, 'BARRACKS').progressSeconds).toBeCloseTo(1, 8);
  });

  it('recovers capture progress at 1x when only the owner defender remains', () => {
    const capture = new ObjectiveCaptureSystem(BLUE_ATTACK);
    const state = controlState([atObjective('WORKSHOP', 'BLUE', 'attacker')]);
    stepCapture(capture, state, 2);
    state.squads = [atObjective('WORKSHOP', 'RED', 'defender')];
    stepCapture(capture, state, 1);
    expect(objective(capture, 'WORKSHOP').progressSeconds).toBeCloseTo(1, 8);
  });

  it('supports symmetric eight-second Secondary recapture and clears its modifier', () => {
    const capture = new ObjectiveCaptureSystem(BLUE_ATTACK);
    const state = controlState([atObjective('BARRACKS', 'BLUE', 'attacker')]);
    stepCapture(capture, state, 8);
    expect(capture.getModifiers().reinforcementCpCostDelta).toBe(1);
    state.squads = [atObjective('BARRACKS', 'RED', 'recapturer')];
    stepCapture(capture, state, 8);
    expect(objective(capture, 'BARRACKS').owner).toBe('RED');
    expect(capture.getModifiers().reinforcementCpCostDelta).toBe(0);
  });

  it('derives all three defender modifiers from authoritative ownership', () => {
    const capture = new ObjectiveCaptureSystem(BLUE_ATTACK);
    const state = controlState([
      atObjective('BARRACKS', 'BLUE', 'a'),
      atObjective('WORKSHOP', 'BLUE', 'b'),
      atObjective('GRANARY', 'BLUE', 'c'),
    ]);
    stepCapture(capture, state, 8);
    expect(capture.getModifiers()).toEqual({
      reinforcementCpCostDelta: 1,
      cpRegenMultiplier: 0.8,
      reinforcementCooldownMultiplier: 1.5,
    });
  });

  it('ends the half with CORE_SUCCESS after a ten-second attacker Command capture', () => {
    const capture = new ObjectiveCaptureSystem(BLUE_ATTACK);
    const state = controlState([atObjective('COMMAND', 'BLUE', 'attacker')]);
    stepCapture(capture, state, 9.95);
    expect(capture.getHalfStatus()).toBe('ACTIVE');
    stepCapture(capture, state, 0.05);
    expect(capture.getHalfStatus()).toBe('CORE_SUCCESS');
    expect(objective(capture, 'COMMAND').owner).toBe('BLUE');
  });

  it('does not allow Command recapture after CORE_SUCCESS in the same half', () => {
    const capture = new ObjectiveCaptureSystem(BLUE_ATTACK);
    const state = controlState([atObjective('COMMAND', 'BLUE', 'attacker')]);
    stepCapture(capture, state, 10);
    state.squads = [atObjective('COMMAND', 'RED', 'defender')];
    stepCapture(capture, state, 10);
    expect(capture.getHalfStatus()).toBe('CORE_SUCCESS');
    expect(objective(capture, 'COMMAND').owner).toBe('BLUE');
  });

  it('gives dead and RETREATING squads zero capture power', () => {
    const capture = new ObjectiveCaptureSystem(BLUE_ATTACK);
    const state = controlState([
      atObjective('GRANARY', 'BLUE', 'dead', { alive: false, order: 'DEAD' }),
      atObjective('GRANARY', 'BLUE', 'retreating', { order: 'RETREATING' }),
    ]);
    stepCapture(capture, state, 2);
    expect(objective(capture, 'GRANARY')).toMatchObject({
      owner: 'RED',
      progressSeconds: 0,
      capturingFaction: null,
    });
  });

  it('accepts capture power only from the four frozen G1 gameplay roles', () => {
    const capture = new ObjectiveCaptureSystem(BLUE_ATTACK);
    const invalid = atObjective('BARRACKS', 'BLUE', 'invalid');
    invalid.role = 'general' as GameplayRole;
    const state = controlState([invalid]);
    stepCapture(capture, state, 1);
    expect(objective(capture, 'BARRACKS').progressSeconds).toBe(0);
  });

  it('enforces the shared 50ms fixed logic step', () => {
    const capture = new ObjectiveCaptureSystem(BLUE_ATTACK);
    expect(() => capture.step(controlState([]), 0.1)).toThrow(/fixed 50ms/i);
    const runtime = new FrontierVillageSimulation(BLUE_ATTACK, {
      attackerDeployments: [], defenderPlacements: [],
    });
    expect(runtime.getSnapshot().fixedStepSeconds).toBe(STEP);
    expect(() => runtime.step(0.1)).toThrow(/fixed 50ms/i);
  });

  it('integrates movement and capture without any siege runtime authority', () => {
    const runtime = new FrontierVillageSimulation(BLUE_ATTACK, {
      attackerDeployments: [{
        squadId: 'blue-core-runner', faction: 'BLUE', role: 'infantry', rallyId: 'NORTH_RALLY',
      }],
      defenderPlacements: [],
    });
    const port = runtime.createCommandPort('local-player');
    expect(port.issue('move-command', {
      kind: 'MOVE', squadId: 'blue-core-runner', target: FRONTIER_VILLAGE_MAP.objectives.COMMAND.position,
    })).toBeNull();
    for (let index = 0; index < 500 && runtime.getSnapshot().halfStatus === 'ACTIVE'; index += 1) runtime.step();
    const snapshot = runtime.getSnapshot();
    expect(snapshot.halfStatus).toBe('CORE_SUCCESS');
    expect(snapshot).not.toHaveProperty('gate');
    expect(snapshot).not.toHaveProperty('walls');
    expect(snapshot).not.toHaveProperty('ladders');
    expect(snapshot.control.squads.every((squad) => G1_ACTIVE_ROLES.includes(squad.role))).toBe(true);
  });
});

describe('G2 public objective observation', () => {
  function observationSnapshot(squads: SquadState[]): FrontierVillageSnapshot {
    const runtime = new FrontierVillageSimulation(BLUE_ATTACK, {
      attackerDeployments: [], defenderPlacements: [],
    });
    const base = runtime.getSnapshot();
    return {
      ...structuredClone(base),
      control: { ...structuredClone(base.control), squads },
    };
  }

  it('always publishes all objective type, position, owner, progress, and contested fields', () => {
    const view = createObjectiveObservation(observationSnapshot([]), 'BLUE');
    expect(view.objectives.map((entry) => entry.id)).toEqual(OBJECTIVE_IDS);
    for (const entry of view.objectives) {
      expect(entry.position).toEqual(FRONTIER_VILLAGE_MAP.objectives[entry.id].position);
      expect(entry).toHaveProperty('kind');
      expect(entry).toHaveProperty('owner');
      expect(entry).toHaveProperty('captureProgress');
      expect(entry).toHaveProperty('contested');
    }
  });

  it('shows nearby enemies but withholds distant enemies outside squad and active-Rally vision', () => {
    const own = makeSquad('blue-scout', 'BLUE', { x: 500, y: 300 });
    const near = makeSquad('red-near', 'RED', { x: 560, y: 300 });
    const far = makeSquad('red-far', 'RED', { x: 1270, y: 420 });
    const view = createObjectiveObservation(observationSnapshot([own, near, far]), 'BLUE');
    expect(view.squads.map((squad) => squad.squadId)).toContain('red-near');
    expect(view.squads.map((squad) => squad.squadId)).not.toContain('red-far');
  });

  it('grants only local vision from active Rallies, never global vision from all four', () => {
    const northEnemy = makeSquad('red-north-local', 'RED', { x: 500, y: 95 });
    const eastEnemy = makeSquad('red-east-inactive', 'RED', { x: 1270, y: 420 });
    const view = createObjectiveObservation(observationSnapshot([northEnemy, eastEnemy]), 'BLUE');
    expect(view.squads.map((squad) => squad.squadId)).toContain('red-north-local');
    expect(view.squads.map((squad) => squad.squadId)).not.toContain('red-east-inactive');
  });
});
