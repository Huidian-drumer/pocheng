import { describe, expect, it } from 'vitest';
import { createVillageControlState } from '../src/game/g1/VillageControlFixture';
import { isGroundPointWalkable } from '../src/game/g1/groundNavigation';
import type { GameplayRole, Point, SquadState } from '../src/game/g1/types';
import { createFrontierVillageHalf } from '../src/game/g2/FrontierVillageHalf';
import {
  FRONTIER_VILLAGE_MAP,
  RALLY_IDS,
  getRallyPairPolicy,
  isInsideVillageDefenseArea,
  pointDistance,
} from '../src/game/g2/FrontierVillageMap';
import { ObjectiveCaptureSystem } from '../src/game/g2/ObjectiveCaptureSystem';
import { createObjectiveObservation } from '../src/game/g2/ObjectiveObservation';
import type { FrontierVillageSnapshot, ObjectiveId, RallyId } from '../src/game/g2/types';
import { createDefenseAIObservation } from '../src/game/g3/DefenseObservation';
import { assessObjectiveThreats } from '../src/game/g3/DefenseThreatModel';
import { DefenseTrace } from '../src/game/g3/DefenseTrace';
import { RuleBasedAIDefenseController } from '../src/game/g3/RuleBasedAIDefenseController';
import {
  G3_AI_DEFENSE_TUNING,
  G3_COMMAND_POINT_RULES,
  G3_DEFAULT_NORTH_WEST_CONFIG,
  G3_EAST_SOUTH_CONFIG,
  G3_FORMAL_RALLY_CONFIGS,
  G3_REINFORCEMENT_RULES,
  isG3FormalRallyConfig,
  validateG3FormalRallyConfig,
} from '../src/game/g3/G3DefenseConfig';
import {
  G3_ATTACKER_ROSTER,
  G3_DEFENDER_ROSTER,
  G3_REINFORCEMENT_SPAWN_POINTS,
  G3_RESERVE_ANCHOR,
  G3_SUPPLY_AREA,
  createG3DefenseFixture,
  validateG3FixtureAnchors,
} from '../src/game/g3/G3DefenseFixture';
import { ReinforcementSystem } from '../src/game/g3/ReinforcementSystem';
import {
  G3DefenseRuntime,
  createG3RuntimeForRallies,
  createReinforcementCommand,
} from '../src/game/g3/G3DefenseRuntime';
import type {
  ActorBoundG3CommandPort,
  DefenseAIObservationView,
  DefenseAIResourceView,
  DefenderSquadPlan,
  G3UnifiedGameplayCommand,
} from '../src/game/g3/types';
import { FrontierVillageSimulation } from '../src/game/g2/FrontierVillageSimulation';

const OPPOSITE_RALLY_CONFIGS: readonly [RallyId, RallyId][] = [
  ['NORTH_RALLY', 'SOUTH_RALLY'],
  ['SOUTH_RALLY', 'NORTH_RALLY'],
  ['EAST_RALLY', 'WEST_RALLY'],
  ['WEST_RALLY', 'EAST_RALLY'],
];

function countRoles(squads: readonly { role: GameplayRole }[]): Record<GameplayRole, number> {
  return squads.reduce<Record<GameplayRole, number>>((counts, squad) => {
    counts[squad.role] += 1;
    return counts;
  }, { infantry: 0, spearman: 0, archer: 0, shield: 0 });
}

function pointOutsideEveryRallyProtection(point: Point): boolean {
  return RALLY_IDS.every((id) => {
    const protectedZone = FRONTIER_VILLAGE_MAP.rallies[id].protectedZone;
    return pointDistance(point, protectedZone.center) > protectedZone.radius;
  });
}

function makeG3Snapshot(bluePosition: Point): FrontierVillageSnapshot {
  const fixture = createG3DefenseFixture(G3_DEFAULT_NORTH_WEST_CONFIG);
  const control = createVillageControlState(fixture.controlFixture);
  for (const squad of control.squads) {
    if (squad.faction === 'BLUE') {
      squad.position = { ...bluePosition };
      squad.path = [];
      squad.order = 'IDLE';
    }
  }
  const capture = new ObjectiveCaptureSystem(G3_DEFAULT_NORTH_WEST_CONFIG);
  return {
    mapId: FRONTIER_VILLAGE_MAP.mapId,
    layoutId: FRONTIER_VILLAGE_MAP.layoutId,
    tick: control.tick,
    fixedStepSeconds: control.fixedStepSeconds,
    halfStatus: 'ACTIVE',
    config: { ...G3_DEFAULT_NORTH_WEST_CONFIG },
    pairPolicy: 'ADJACENT_APPROVED',
    rallies: fixture.rallies.map((rally) => ({ ...rally })),
    objectives: capture.getStates().map((objective) => ({ ...objective })),
    modifiers: { ...capture.getModifiers() },
    control,
  };
}

function defensePlans() {
  return new Map(G3_DEFENDER_ROSTER.map((plan) => [plan.squadId, plan]));
}

function reinforcementHarness() {
  const fixture = createG3DefenseFixture(G3_DEFAULT_NORTH_WEST_CONFIG);
  const simulation = new FrontierVillageSimulation(fixture.config, undefined, fixture);
  const plans = new Map<string, DefenderSquadPlan>(
    G3_DEFENDER_ROSTER.map((plan) => [plan.squadId, plan]),
  );
  const trace = new DefenseTrace();
  const reinforcement = new ReinforcementSystem(fixture, trace, (plan) => plans.set(plan.squadId, plan));
  const observation = createDefenseAIObservation(simulation.getObservation('RED'), plans);
  return { fixture, simulation, plans, trace, reinforcement, observation };
}

function unsafeAtSupply(observation: DefenseAIObservationView): DefenseAIObservationView {
  return {
    ...observation,
    visibleEnemies: [{
      squadId: 'blue-visible-at-supply',
      faction: 'BLUE',
      role: 'infantry',
      alive: true,
      hp: 100,
      maxHp: 100,
      position: { ...G3_SUPPLY_AREA.center },
      order: 'IDLE',
      visibility: 'VISIBLE_ENEMY',
    }],
  };
}

function aiObservationAt(bluePosition: Point, tick = 0): DefenseAIObservationView {
  const source = createObjectiveObservation(makeG3Snapshot(bluePosition), 'RED');
  const observation = createDefenseAIObservation(source, defensePlans());
  return { ...observation, tick };
}

function withObjective(
  observation: DefenseAIObservationView,
  objectiveId: ObjectiveId,
  changes: Partial<DefenseAIObservationView['objectives'][number]>,
  tick = observation.tick,
): DefenseAIObservationView {
  return {
    ...observation,
    tick,
    objectives: observation.objectives.map((objective) => objective.id === objectiveId
      ? { ...objective, ...changes }
      : objective),
  };
}

function aiResources(changes: Partial<DefenseAIResourceView> = {}): DefenseAIResourceView {
  return {
    faction: 'RED',
    commandPoints: 5,
    commandPointMaximum: 10,
    commandPointRegenPerSecond: 0.5,
    reinforcementPool: { infantry: 2, spearman: 1, archer: 1, shield: 1 },
    reinforcementCooldownRemainingSeconds: 0,
    supplyAreaSafe: true,
    ...changes,
  };
}

function recordingPort(faction: 'RED' | 'BLUE' = 'RED') {
  const issued: { commandId: string; command: G3UnifiedGameplayCommand; issuedTick: number }[] = [];
  const port: ActorBoundG3CommandPort = {
    actorId: 'ai-defense-v0',
    faction,
    getCurrentTick: () => issued.at(-1)?.issuedTick ?? 0,
    issue: (commandId, command, issuedTick = 0) => {
      issued.push({ commandId, command: structuredClone(command), issuedTick });
      return null;
    },
  };
  return { port, issued };
}

function createControllerHarness() {
  const fixture = createG3DefenseFixture(G3_DEFAULT_NORTH_WEST_CONFIG);
  const trace = new DefenseTrace();
  const recorded = recordingPort();
  const controller = new RuleBasedAIDefenseController(
    fixture.reserveAnchor,
    [fixture.config.primaryRally, fixture.config.secondaryRally],
    recorded.port,
    trace,
  );
  return { fixture, trace, controller, issued: recorded.issued };
}

function stepRuntime(runtime: G3DefenseRuntime, steps: number): void {
  for (let index = 0; index < steps; index += 1) runtime.step();
}

function moveAllBlue(runtime: G3DefenseRuntime, target: Point, commandPrefix: string): string[] {
  const port = runtime.createCommandPort('local-player');
  const squadIds = runtime.getSnapshot().control.squads
    .filter((squad) => squad.faction === 'BLUE' && squad.alive)
    .map((squad) => squad.squadId);
  squadIds.forEach((squadId, index) => {
    expect(port.issue(`${commandPrefix}-${index}`, { kind: 'MOVE', squadId, target })).toBeNull();
  });
  return squadIds;
}

describe('G3 FIRST PLAYABLE Rally product envelope', () => {
  it('contains exactly the eight directed adjacent Rally configurations', () => {
    expect(G3_FORMAL_RALLY_CONFIGS).toHaveLength(8);
    expect(new Set(G3_FORMAL_RALLY_CONFIGS.map((config) =>
      `${config.primaryRally}->${config.secondaryRally}`)).size).toBe(8);

    for (const config of G3_FORMAL_RALLY_CONFIGS) {
      expect(config.attackerFaction).toBe('BLUE');
      expect(config.defenderFaction).toBe('RED');
      expect(config.primaryRally).not.toBe(config.secondaryRally);
      expect(getRallyPairPolicy(config.primaryRally, config.secondaryRally)).toBe('ADJACENT_APPROVED');
      expect(isG3FormalRallyConfig(config)).toBe(true);
      expect(() => validateG3FormalRallyConfig(config)).not.toThrow();
    }
  });

  it('keeps both required G3 runtime configurations in the formal set', () => {
    expect(G3_DEFAULT_NORTH_WEST_CONFIG).toMatchObject({
      primaryRally: 'NORTH_RALLY',
      secondaryRally: 'WEST_RALLY',
    });
    expect(G3_EAST_SOUTH_CONFIG).toMatchObject({
      primaryRally: 'EAST_RALLY',
      secondaryRally: 'SOUTH_RALLY',
    });
    expect(isG3FormalRallyConfig(G3_DEFAULT_NORTH_WEST_CONFIG)).toBe(true);
    expect(isG3FormalRallyConfig(G3_EAST_SOUTH_CONFIG)).toBe(true);
  });

  it('rejects opposite pairs from G3 while retaining their frozen G2 compatibility', () => {
    for (const [primaryRally, secondaryRally] of OPPOSITE_RALLY_CONFIGS) {
      const config = {
        attackerFaction: 'BLUE' as const,
        defenderFaction: 'RED' as const,
        primaryRally,
        secondaryRally,
      };
      expect(getRallyPairPolicy(primaryRally, secondaryRally)).toBe('OPPOSITE_PRODUCT_DEFERRED');
      expect(createFrontierVillageHalf(config).pairPolicy).toBe('OPPOSITE_PRODUCT_DEFERRED');
      expect(isG3FormalRallyConfig(config)).toBe(false);
      expect(() => validateG3FormalRallyConfig(config)).toThrow(/adjacent|deferred|formal/i);
    }
  });
});

describe('G3 fixed DEV rosters and defense posts', () => {
  it('defines the exact six-squad attacker test roster', () => {
    expect(G3_ATTACKER_ROSTER).toHaveLength(6);
    expect(countRoles(G3_ATTACKER_ROSTER)).toEqual({
      infantry: 2,
      spearman: 1,
      archer: 2,
      shield: 1,
    });
  });

  it('defines the exact seven-squad defender roster', () => {
    expect(G3_DEFENDER_ROSTER).toHaveLength(7);
    expect(countRoles(G3_DEFENDER_ROSTER)).toEqual({
      infantry: 3,
      spearman: 2,
      archer: 1,
      shield: 1,
    });
  });

  it('places the frozen roles at Command, each Secondary, and the central reserve', () => {
    const byPost = G3_DEFENDER_ROSTER.reduce<Record<string, typeof G3_DEFENDER_ROSTER[number][]>>(
      (posts, plan) => {
        (posts[plan.postId] ??= []).push(plan);
        return posts;
      },
      {},
    );
    expect((byPost.COMMAND ?? []).map((plan) => plan.role).sort()).toEqual(['archer', 'shield']);
    expect((byPost.BARRACKS ?? []).map((plan) => plan.role)).toEqual(['infantry']);
    expect((byPost.WORKSHOP ?? []).map((plan) => plan.role)).toEqual(['spearman']);
    expect((byPost.GRANARY ?? []).map((plan) => plan.role)).toEqual(['infantry']);
    expect((byPost.CENTRAL_RESERVE ?? []).map((plan) => plan.role).sort()).toEqual(['infantry', 'spearman']);
  });

  it('builds independent six-attacker/seven-defender runtime fixtures for both required configs', () => {
    for (const config of [G3_DEFAULT_NORTH_WEST_CONFIG, G3_EAST_SOUTH_CONFIG]) {
      const fixture = createG3DefenseFixture(config);
      const attackers = fixture.controlFixture.initialSquads.filter((squad: SquadState) => squad.faction === 'BLUE');
      const defenders = fixture.controlFixture.initialSquads.filter((squad: SquadState) => squad.faction === 'RED');
      expect(attackers).toHaveLength(6);
      expect(defenders).toHaveLength(7);
      expect(countRoles(attackers)).toEqual({ infantry: 2, spearman: 1, archer: 2, shield: 1 });
      expect(countRoles(defenders)).toEqual({ infantry: 3, spearman: 2, archer: 1, shield: 1 });
      expect(fixture.controlFixture.commandPointConfig.BLUE).toEqual({ initial: 5, max: 10 });
      expect(fixture.controlFixture.commandPointConfig.RED).toEqual({ initial: 5, max: 10 });
    }
  });
});

describe('G3 defense-anchor and supply legality', () => {
  it('passes the fixture-owned aggregate anchor validation', () => {
    expect(validateG3FixtureAnchors()).toBe(true);
  });

  it('keeps every objective defense anchor on legal village ground but off the exact center', () => {
    const garrisons = G3_DEFENDER_ROSTER.filter((plan) => !plan.centralReserve);
    expect(new Set(garrisons.map((plan) => plan.homeObjectiveId))).toEqual(
      new Set<ObjectiveId>(['COMMAND', 'BARRACKS', 'WORKSHOP', 'GRANARY']),
    );
    for (const plan of garrisons) {
      const objective = FRONTIER_VILLAGE_MAP.objectives[plan.homeObjectiveId];
      expect(
        isGroundPointWalkable(FRONTIER_VILLAGE_MAP.groundNavigation, plan.defenseAnchor, 16),
        plan.squadId,
      ).toBe(true);
      expect(isInsideVillageDefenseArea(plan.defenseAnchor), plan.squadId).toBe(true);
      expect(pointDistance(plan.defenseAnchor, objective.position), plan.squadId).toBeGreaterThan(0);
      expect(pointOutsideEveryRallyProtection(plan.defenseAnchor), plan.squadId).toBe(true);
    }
  });

  it('starts the two reserve squads at the reserve anchor outside Command capture', () => {
    expect(isGroundPointWalkable(FRONTIER_VILLAGE_MAP.groundNavigation, G3_RESERVE_ANCHOR, 16)).toBe(true);
    expect(isInsideVillageDefenseArea(G3_RESERVE_ANCHOR)).toBe(true);
    expect(pointDistance(
      G3_RESERVE_ANCHOR,
      FRONTIER_VILLAGE_MAP.objectives.COMMAND.position,
    )).toBeGreaterThan(FRONTIER_VILLAGE_MAP.objectives.COMMAND.radius);

    const fixture = createG3DefenseFixture(G3_DEFAULT_NORTH_WEST_CONFIG);
    const reserveIds = new Set(G3_DEFENDER_ROSTER
      .filter((plan) => plan.centralReserve)
      .map((plan) => plan.squadId));
    const reserve = fixture.controlFixture.initialSquads.filter((squad: SquadState) => reserveIds.has(squad.squadId));
    expect(reserve).toHaveLength(2);
    expect(reserve.every((squad: SquadState) => pointDistance(squad.position, G3_RESERVE_ANCHOR) <= 21)).toBe(true);
    expect(reserve.reduce((sum: number, squad: SquadState) => sum + squad.position.x, 0) / reserve.length)
      .toBe(G3_RESERVE_ANCHOR.x);
    expect(reserve.reduce((sum: number, squad: SquadState) => sum + squad.position.y, 0) / reserve.length)
      .toBe(G3_RESERVE_ANCHOR.y);
  });

  it('keeps supply and every reinforcement spawn outside Command capture and Rally protection', () => {
    const points = [G3_SUPPLY_AREA.center, ...G3_REINFORCEMENT_SPAWN_POINTS];
    for (const point of points) {
      expect(isGroundPointWalkable(FRONTIER_VILLAGE_MAP.groundNavigation, point, 16)).toBe(true);
      expect(isInsideVillageDefenseArea(point)).toBe(true);
      expect(pointDistance(point, FRONTIER_VILLAGE_MAP.objectives.COMMAND.position))
        .toBeGreaterThan(FRONTIER_VILLAGE_MAP.objectives.COMMAND.radius);
      expect(pointOutsideEveryRallyProtection(point)).toBe(true);
    }
  });
});

describe('G3 legal ObservationView and deterministic threat input', () => {
  it('produces identical RED AI input when hidden BLUE exact positions differ', () => {
    const northHidden = createObjectiveObservation(makeG3Snapshot({ x: 500, y: 85 }), 'RED');
    const eastHidden = createObjectiveObservation(makeG3Snapshot({ x: 1270, y: 420 }), 'RED');
    expect(northHidden.squads.some((squad) => squad.faction === 'BLUE')).toBe(false);
    expect(eastHidden.squads.some((squad) => squad.faction === 'BLUE')).toBe(false);

    const northAI = createDefenseAIObservation(northHidden, defensePlans());
    const eastAI = createDefenseAIObservation(eastHidden, defensePlans());
    expect(northAI).toEqual(eastAI);
    expect(assessObjectiveThreats(northAI)).toEqual(assessObjectiveThreats(eastAI));
    expect(assessObjectiveThreats(northAI).every((threat) => threat.breakdown.total === 0)).toBe(true);
  });

  it('exposes a legitimately observed North attacker and raises Barracks threat', () => {
    const source = createObjectiveObservation(makeG3Snapshot({ x: 650, y: 255 }), 'RED');
    expect(source.squads.filter((squad) => squad.faction === 'BLUE')).toHaveLength(6);
    const observation = createDefenseAIObservation(source, defensePlans());
    const threat = assessObjectiveThreats(observation);
    const barracks = threat.find((entry) => entry.objectiveId === 'BARRACKS');
    expect(observation.visibleEnemies).toHaveLength(6);
    expect(barracks?.breakdown.visibleEnemyCount).toBeGreaterThanOrEqual(3);
    expect(barracks?.massAttackObserved).toBe(true);
    expect(barracks?.breakdown.total).toBeGreaterThan(0);
  });

  it('exposes a legitimately observed East attacker and raises Workshop threat', () => {
    const source = createObjectiveObservation(makeG3Snapshot({ x: 1080, y: 500 }), 'RED');
    const observation = createDefenseAIObservation(source, defensePlans());
    const workshop = assessObjectiveThreats(observation)
      .find((entry) => entry.objectiveId === 'WORKSHOP');
    expect(observation.visibleEnemies.length).toBeGreaterThanOrEqual(3);
    expect(workshop?.massAttackObserved).toBe(true);
    expect(workshop?.breakdown.total).toBeGreaterThan(0);
  });

  it('does not expose enemy paths, rally points, cooldowns, or hidden controller state to AI', () => {
    const source = createObjectiveObservation(makeG3Snapshot({ x: 650, y: 255 }), 'RED');
    const observation = createDefenseAIObservation(source, defensePlans());
    const serialized = JSON.stringify(observation.visibleEnemies);
    expect(serialized).not.toContain('path');
    expect(serialized).not.toContain('rally');
    expect(serialized).not.toContain('cooldown');
    expect(serialized).not.toContain('target');
    expect(serialized).not.toContain('controller');
  });
});

describe('G3 frozen DEV timing and resource boundaries', () => {
  it('uses one-second director evaluation, two-second commitment, and 50% Command emergency', () => {
    expect(G3_AI_DEFENSE_TUNING.directorIntervalSeconds).toBe(1);
    expect(G3_AI_DEFENSE_TUNING.minimumCommitmentSeconds).toBe(2);
    expect(G3_AI_DEFENSE_TUNING.commandEmergencyCaptureProgress).toBe(0.5);
  });

  it('bounds pursuit by both 140 world units and three seconds', () => {
    expect(G3_AI_DEFENSE_TUNING.pursuitMaximumDistance).toBe(140);
    expect(G3_AI_DEFENSE_TUNING.pursuitMaximumSeconds).toBe(3);
  });

  it('freezes the five-squad reinforcement pool, cost, cooldown, and supply safety radius', () => {
    expect(G3_REINFORCEMENT_RULES.initialPool).toEqual({
      infantry: 2,
      spearman: 1,
      archer: 1,
      shield: 1,
    });
    expect(G3_REINFORCEMENT_RULES.baseCost).toBe(3);
    expect(G3_REINFORCEMENT_RULES.baseCooldownSeconds).toBe(12);
    expect(G3_REINFORCEMENT_RULES.supplyUnsafeEnemyRadius).toBe(100);
  });

  it('keeps both factions on the same 5/10 CP rules with one shared base regen', () => {
    expect(G3_COMMAND_POINT_RULES.initial).toBe(5);
    expect(G3_COMMAND_POINT_RULES.maximum).toBe(10);
    expect(G3_COMMAND_POINT_RULES.baseRegenPerSecond).toBeGreaterThan(0);
  });
});

describe('G3 Defense Director and squad tactical control', () => {
  it('evaluates high-level defense at one-second intervals instead of every 50ms step', () => {
    const harness = createControllerHarness();
    const hidden = aiObservationAt({ x: 500, y: 85 });
    harness.controller.beforeFixedStep(hidden, aiResources());
    harness.controller.beforeFixedStep({ ...hidden, tick: 1 }, aiResources());
    harness.controller.beforeFixedStep({ ...hidden, tick: 19 }, aiResources());
    expect(harness.trace.getAll().filter((event) => event.kind === 'OBSERVATION_EVALUATED')).toHaveLength(1);
    harness.controller.beforeFixedStep({ ...hidden, tick: 20 }, aiResources());
    expect(harness.trace.getAll().filter((event) => event.kind === 'OBSERVATION_EVALUATED')).toHaveLength(2);
  });

  it('keeps four objective garrisons and two central-reserve squads separated at idle', () => {
    const harness = createControllerHarness();
    harness.controller.beforeFixedStep(aiObservationAt({ x: 500, y: 85 }), aiResources());
    const debug = harness.controller.getDebugView(0, aiResources());
    expect(debug.lastDecision?.priority).toBe('IDLE');
    expect(debug.assignments).toHaveLength(7);
    expect(debug.assignments.filter((assignment) => assignment.kind === 'RESERVE')).toHaveLength(2);
    expect(debug.assignments.filter((assignment) => assignment.kind === 'GARRISON')).toHaveLength(5);
    expect(debug.assignments.every((assignment) => assignment.targetPosition.x
      !== FRONTIER_VILLAGE_MAP.objectives.COMMAND.position.x
      || assignment.targetPosition.y !== FRONTIER_VILLAGE_MAP.objectives.COMMAND.position.y)).toBe(true);
  });

  it('raises North/Barracks pressure, sends one reserve, and retains the configured minimum reserve', () => {
    const harness = createControllerHarness();
    const north = aiObservationAt({ x: 650, y: 255 });
    harness.controller.beforeFixedStep(north, aiResources());
    const debug = harness.controller.getDebugView(0, aiResources());
    expect(debug.lastDecision?.objectiveId).toBe('BARRACKS');
    expect(debug.lastDecision?.priority).toBe('OBSERVED_MASS_ATTACK');
    const reserves = debug.assignments.filter((assignment) => assignment.postId === 'CENTRAL_RESERVE');
    expect(reserves).toHaveLength(2);
    expect(reserves.filter((assignment) => assignment.kind === 'BOUNDED_PURSUIT')).toHaveLength(1);
    expect(reserves.filter((assignment) => assignment.kind === 'RESERVE')).toHaveLength(1);
    expect(harness.issued.filter((entry) => entry.command.kind === 'ATTACK'
      && reserves.some((assignment) => 'squadId' in entry.command
        && entry.command.squadId === assignment.squadId))).toHaveLength(1);
  });

  it('holds a committed reserve assignment against a one-second feint, then retasks after commitment', () => {
    const harness = createControllerHarness();
    const north = aiObservationAt({ x: 650, y: 255 }, 0);
    const east = aiObservationAt({ x: 1080, y: 500 }, 20);
    harness.controller.beforeFixedStep(north, aiResources());
    harness.controller.beforeFixedStep(east, aiResources());
    const duringCommitment = harness.controller.getDebugView(20, aiResources()).assignments
      .filter((assignment) => assignment.postId === 'CENTRAL_RESERVE');
    expect(duringCommitment.filter((assignment) => assignment.kind === 'BOUNDED_PURSUIT')).toHaveLength(1);
    expect(duringCommitment.filter((assignment) => assignment.kind === 'BOUNDED_PURSUIT')
      .every((assignment) => assignment.targetObjectiveId === 'BARRACKS')).toBe(true);
    expect(duringCommitment.filter((assignment) => assignment.kind === 'RESERVE')).toHaveLength(1);

    harness.controller.beforeFixedStep({ ...east, tick: 60 }, aiResources());
    harness.controller.beforeFixedStep({ ...east, tick: 100 }, aiResources());
    const afterCommitment = harness.controller.getDebugView(100, aiResources()).assignments
      .filter((assignment) => assignment.postId === 'CENTRAL_RESERVE');
    expect(afterCommitment.filter((assignment) => assignment.kind !== 'RESERVE')
      .every((assignment) => assignment.targetObjectiveId === 'WORKSHOP')).toBe(true);
    expect(afterCommitment.filter((assignment) => assignment.kind === 'RESERVE')).toHaveLength(1);
  });

  it('attempts a legal Secondary recapture only while Command is safe', () => {
    const safeHarness = createControllerHarness();
    const hidden = aiObservationAt({ x: 500, y: 85 });
    const barracksLost = withObjective(hidden, 'BARRACKS', {
      owner: 'BLUE', status: 'ATTACKER_CONTROLLED', capturingFaction: null,
      captureProgress: 0, progressSeconds: 0,
    });
    safeHarness.controller.beforeFixedStep(barracksLost, aiResources());
    expect(safeHarness.controller.getDebugView(0, aiResources()).assignments
      .find((assignment) => assignment.squadId === 'red-infantry-barracks'))
      .toMatchObject({ kind: 'RECAPTURE', targetObjectiveId: 'BARRACKS' });

    const criticalHarness = createControllerHarness();
    const commandCritical = withObjective(barracksLost, 'COMMAND', {
      status: 'CAPTURING', capturingFaction: 'BLUE', captureProgress: 0.3, progressSeconds: 3,
    });
    criticalHarness.controller.beforeFixedStep(commandCritical, aiResources());
    expect(criticalHarness.controller.getDebugView(0, aiResources()).assignments
      .find((assignment) => assignment.squadId === 'red-infantry-barracks')?.kind).not.toBe('RECAPTURE');
  });

  it('returns Command garrison and reserve on capture pressure below emergency threshold', () => {
    const harness = createControllerHarness();
    const critical = withObjective(aiObservationAt({ x: 500, y: 85 }), 'COMMAND', {
      status: 'CAPTURING', capturingFaction: 'BLUE', captureProgress: 0.3, progressSeconds: 3,
    });
    harness.controller.beforeFixedStep(critical, aiResources());
    const debug = harness.controller.getDebugView(0, aiResources());
    expect(debug.commandCritical).toBe(true);
    expect(debug.lastDecision?.priority).toBe('COMMAND_CRITICAL');
    const commandCore = new Set([
      'red-shield-command', 'red-archer-command', 'red-infantry-reserve', 'red-spearman-reserve',
    ]);
    expect(debug.assignments.filter((assignment) => commandCore.has(assignment.squadId))
      .every((assignment) => assignment.targetObjectiveId === 'COMMAND')).toBe(true);
  });

  it('activates >=50% emergency defense but retains at least two Secondary garrisons', () => {
    const harness = createControllerHarness();
    const emergency = withObjective(aiObservationAt({ x: 500, y: 85 }), 'COMMAND', {
      status: 'CAPTURING', capturingFaction: 'BLUE', captureProgress: 0.5, progressSeconds: 5,
    });
    harness.controller.beforeFixedStep(emergency, aiResources());
    const debug = harness.controller.getDebugView(0, aiResources());
    expect(debug.lastDecision?.explanation).toMatch(/50%|emergency/i);
    const secondaryIds = new Set(['red-infantry-barracks', 'red-spearman-workshop', 'red-infantry-granary']);
    const secondaries = debug.assignments.filter((assignment) => secondaryIds.has(assignment.squadId));
    expect(secondaries.filter((assignment) => assignment.kind === 'COMMAND_EMERGENCY')).toHaveLength(1);
    expect(secondaries.filter((assignment) => assignment.kind === 'GARRISON')).toHaveLength(2);
  });

  it('ends an observed pursuit at the three-second time boundary', () => {
    const harness = createControllerHarness();
    const north = aiObservationAt({ x: 650, y: 255 }, 0);
    harness.controller.beforeFixedStep(north, aiResources());
    harness.controller.beforeFixedStep({ ...north, tick: 60 }, aiResources());
    const ended = harness.trace.getAll().filter((event) => event.kind === 'PURSUIT_ENDED');
    expect(ended.some((event) => event.details.reason === 'TIME_LIMIT')).toBe(true);
    const reserves = harness.controller.getDebugView(60, aiResources()).assignments
      .filter((assignment) => assignment.postId === 'CENTRAL_RESERVE');
    expect(reserves.filter((assignment) => assignment.kind === 'RETURN_HOME')).toHaveLength(1);
    expect(reserves.filter((assignment) => assignment.kind === 'RESERVE')).toHaveLength(1);
  });

  it('ends pursuit at 140 world units from the squad home anchor', () => {
    const harness = createControllerHarness();
    const north = aiObservationAt({ x: 650, y: 255 }, 0);
    harness.controller.beforeFixedStep(north, aiResources());
    const far = {
      ...north,
      tick: 1,
      ownSquads: north.ownSquads.map((squad) => squad.centralReserve
        ? { ...squad, position: { x: squad.defenseAnchor.x - 141, y: squad.defenseAnchor.y } }
        : squad),
    };
    harness.controller.beforeFixedStep(far, aiResources());
    expect(harness.trace.getAll().filter((event) => event.kind === 'PURSUIT_ENDED')
      .some((event) => event.details.reason === 'DISTANCE_LIMIT')).toBe(true);
  });

  it('never creates a permanent defense assignment inside an active Rally protected zone', () => {
    const harness = createControllerHarness();
    const north = aiObservationAt({ x: 650, y: 255 }, 0);
    const protectedCenter = FRONTIER_VILLAGE_MAP.rallies.NORTH_RALLY.protectedZone.center;
    const atProtectedBoundary = {
      ...north,
      visibleEnemies: north.visibleEnemies.map((enemy) => ({
        ...enemy,
        position: { ...protectedCenter },
      })),
    };
    harness.controller.beforeFixedStep(atProtectedBoundary, aiResources());
    const assignments = harness.controller.getDebugView(0, aiResources()).assignments;
    expect(assignments.every((assignment) => pointDistance(
      assignment.targetPosition,
      protectedCenter,
    ) > FRONTIER_VILLAGE_MAP.rallies.NORTH_RALLY.protectedZone.radius)).toBe(true);
  });

  it('does not start a pursuit when the defender could cross Rally protection on the next fixed step', () => {
    const harness = createControllerHarness();
    const north = aiObservationAt({ x: 650, y: 255 }, 0);
    const zone = FRONTIER_VILLAGE_MAP.rallies.NORTH_RALLY.protectedZone;
    const nearBoundary = {
      ...north,
      ownSquads: north.ownSquads.map((squad) => (squad.centralReserve
        ? { ...squad, position: { x: zone.center.x, y: zone.center.y + zone.radius + 1 } }
        : squad)),
    };
    harness.controller.beforeFixedStep(nearBoundary, aiResources());
    const reserves = harness.controller.getDebugView(0, aiResources()).assignments
      .filter((assignment) => assignment.postId === 'CENTRAL_RESERVE');
    expect(reserves.some((assignment) => assignment.kind === 'BOUNDED_PURSUIT')).toBe(false);
    expect(harness.issued.some((entry) => entry.command.kind === 'ATTACK'
      && reserves.some((assignment) => 'squadId' in entry.command
        && entry.command.squadId === assignment.squadId))).toBe(false);
  });

  it('returns before a lost-visibility last-known move could cross Rally protection', () => {
    const harness = createControllerHarness();
    const north = aiObservationAt({ x: 650, y: 255 }, 0);
    harness.controller.beforeFixedStep(north, aiResources());
    const responder = harness.controller.getDebugView(0, aiResources()).assignments
      .find((assignment) => assignment.kind === 'BOUNDED_PURSUIT');
    expect(responder).toBeDefined();

    const hidden = aiObservationAt({ x: 500, y: 85 }, 1);
    const zone = FRONTIER_VILLAGE_MAP.rallies.NORTH_RALLY.protectedZone;
    const nearBoundary = {
      ...hidden,
      ownSquads: hidden.ownSquads.map((squad) => (squad.squadId === responder?.squadId
        ? { ...squad, position: { x: zone.center.x, y: zone.center.y + zone.radius + 1 } }
        : squad)),
    };
    const issuedBeforeGuard = harness.issued.length;
    harness.controller.beforeFixedStep(nearBoundary, aiResources());
    const issuedByGuard = harness.issued.slice(issuedBeforeGuard);
    const responderCommands = issuedByGuard.filter((entry) => 'squadId' in entry.command
      && entry.command.squadId === responder?.squadId);
    expect(harness.controller.getDebugView(1, aiResources()).assignments
      .find((assignment) => assignment.squadId === responder?.squadId)?.kind).toBe('RETURN_HOME');
    expect(responderCommands).toHaveLength(1);
    expect(responderCommands[0]?.command).toMatchObject({ kind: 'MOVE', squadId: responder?.squadId });
    expect(harness.trace.getAll().filter((event) => event.kind === 'PURSUIT_ENDED'
      && event.squadId === responder?.squadId).at(-1)?.details.reason)
      .toBe('RALLY_PROTECTED_ZONE');
  });

  it('requests reinforcement only through the unified port when field strength is below threshold', () => {
    const harness = createControllerHarness();
    const observation = aiObservationAt({ x: 500, y: 85 });
    const weakened = { ...observation, ownSquads: observation.ownSquads.slice(0, 6) };
    harness.controller.beforeFixedStep(weakened, aiResources());
    expect(harness.controller.getDebugView(0, aiResources()).lastDecision?.requestedReinforcementRole)
      .toBe('infantry');
    expect(harness.issued.some((entry) => entry.command.kind === 'REQUEST_REINFORCEMENT'
      && entry.command.role === 'infantry')).toBe(true);
  });

  it('refuses construction with a non-RED actor-bound command port', () => {
    const fixture = createG3DefenseFixture(G3_DEFAULT_NORTH_WEST_CONFIG);
    const blue = recordingPort('BLUE');
    expect(() => new RuleBasedAIDefenseController(
      fixture.reserveAnchor,
      [fixture.config.primaryRally, fixture.config.secondaryRally],
      blue.port,
      new DefenseTrace(),
    )).toThrow(/RED/i);
  });
});

describe('G3 composed runtime integration', () => {
  it('runs both required adjacent Rally configurations through fixed-step AI without fatal errors', () => {
    const runtimes = [
      createG3RuntimeForRallies('NORTH_RALLY', 'WEST_RALLY'),
      createG3RuntimeForRallies('EAST_RALLY', 'SOUTH_RALLY'),
    ];
    for (const runtime of runtimes) {
      stepRuntime(runtime, 120);
      expect(runtime.getSnapshot().tick).toBe(120);
      expect(runtime.getSnapshot().fixedStepSeconds).toBe(0.05);
      expect(runtime.getSnapshot().pairPolicy).toBe('ADJACENT_APPROVED');
      expect(runtime.getAIDebugView().assignments).toHaveLength(7);
      expect(runtime.getRuntimeTrace().some((event) => event.kind === 'DECISION_MADE')).toBe(true);
    }
  });

  it('enforces 50ms runtime steps and rejects opposite product configs', () => {
    const runtime = new G3DefenseRuntime({ aiEnabled: false });
    expect(() => runtime.step(0.1)).toThrow(/50ms|fixed/i);
    expect(() => createG3RuntimeForRallies('NORTH_RALLY', 'SOUTH_RALLY')).toThrow(/deferred|opposite/i);
  });

  it('routes reinforcement through the unified actor-bound API and rejects BLUE requests', () => {
    const runtime = new G3DefenseRuntime({ aiEnabled: false });
    const blue = runtime.createCommandPort('local-player');
    const red = runtime.createCommandPort('ai-defense-v0');
    expect(blue.issue('blue-reinforce-cheat', createReinforcementCommand('shield')))
      .toMatchObject({ accepted: false, reasonCode: 'WRONG_FACTION' });
    expect(red.issue('red-reinforce-legal', createReinforcementCommand('infantry'))).toBeNull();
    runtime.step();
    const legalResult = runtime.drainCommandResults()
      .find((result) => result.commandId === 'red-reinforce-legal');
    expect(legalResult).toMatchObject({ accepted: true, reasonCode: 'OK' });
    expect(runtime.getReinforcementView().reinforcementPool.infantry).toBe(1);
    expect(runtime.getSnapshot().control.commandPoints.RED.current).toBeCloseTo(2.025, 8);
    expect(runtime.getSnapshot().control.commandPoints.BLUE.current).toBeCloseTo(5.025, 8);
  });

  it('produces an end-to-end Observation -> Threat -> Decision -> GameplayCommand -> movement trace', () => {
    const runtime = new G3DefenseRuntime();
    runtime.step();
    const idleBarracks = runtime.getRuntimeTrace().find((event) => event.kind === 'THREAT_UPDATED'
      && event.objectiveId === 'BARRACKS');
    expect(idleBarracks?.details.total).toBe(0);

    moveAllBlue(runtime, { x: 650, y: 255 }, 'north-pressure');
    stepRuntime(runtime, 220);
    const trace = runtime.getRuntimeTrace();
    const threatIndex = trace.findIndex((event) => event.kind === 'THREAT_UPDATED'
      && event.objectiveId === 'BARRACKS' && Number(event.details.total) > 0);
    const decisionIndex = trace.findIndex((event, index) => index > threatIndex
      && event.kind === 'DECISION_MADE' && event.objectiveId === 'BARRACKS');
    const commandIndex = trace.findIndex((event, index) => index > decisionIndex
      && event.kind === 'GAMEPLAY_COMMAND_ISSUED');
    const resultIndex = trace.findIndex((event, index) => index > commandIndex
      && event.kind === 'GAMEPLAY_COMMAND_RESULT');
    const movementIndex = trace.findIndex((event, index) => index > commandIndex
      && event.kind === 'SQUAD_MOVED');
    const reserveResponse = trace.find((event, index) => index > decisionIndex
      && event.kind === 'GAMEPLAY_COMMAND_ISSUED'
      && event.objectiveId === 'BARRACKS'
      && event.squadId?.includes('reserve'));
    const reserveResult = trace.find((event) => event.kind === 'GAMEPLAY_COMMAND_RESULT'
      && event.commandId === reserveResponse?.commandId);
    const reserveMovement = trace.find((event) => event.kind === 'SQUAD_MOVED'
      && event.squadId === reserveResponse?.squadId
      && event.sequence > (reserveResponse?.sequence ?? Number.MAX_SAFE_INTEGER));
    expect(threatIndex).toBeGreaterThanOrEqual(0);
    expect(decisionIndex).toBeGreaterThan(threatIndex);
    expect(commandIndex).toBeGreaterThan(decisionIndex);
    expect(resultIndex).toBeGreaterThan(commandIndex);
    expect(movementIndex).toBeGreaterThan(commandIndex);
    expect(reserveResponse).toBeDefined();
    expect(reserveResult?.details.accepted).toBe(true);
    expect(reserveMovement).toBeDefined();
    expect(runtime.getDefenseAIObservation().visibleEnemies.length).toBeGreaterThan(0);
  }, 20_000);

  it('keeps runtime AI idle while attackers remain hidden at Rally', () => {
    const runtime = new G3DefenseRuntime();
    stepRuntime(runtime, 21);
    const debug = runtime.getAIDebugView();
    expect(runtime.getDefenseAIObservation().visibleEnemies).toHaveLength(0);
    expect(debug.lastDecision?.priority).toBe('IDLE');
    expect(debug.assignments.filter((assignment) => assignment.kind === 'RESERVE')).toHaveLength(2);
    expect(debug.threats.every((threat) => threat.breakdown.total === 0)).toBe(true);
  });

  it('moves a runtime reinforcement from Supply Area via a normal RED MOVE command', () => {
    const runtime = new G3DefenseRuntime({ aiEnabled: false });
    const red = runtime.createCommandPort('ai-defense-v0');
    expect(red.issue('runtime-spawn', createReinforcementCommand('spearman'))).toBeNull();
    runtime.step();
    const spawnedId = runtime.drainCommandResults()
      .find((result) => result.commandId === 'runtime-spawn')?.affectedEntityIds?.[0];
    expect(spawnedId).toBeDefined();
    const start = runtime.getSnapshot().control.squads.find((squad) => squad.squadId === spawnedId)!.position;
    expect(red.issue('runtime-spawn-move', {
      kind: 'MOVE', squadId: spawnedId!, target: { ...G3_RESERVE_ANCHOR },
    })).toBeNull();
    stepRuntime(runtime, 12);
    expect(runtime.drainCommandResults().find((result) => result.commandId === 'runtime-spawn-move'))
      .toMatchObject({ accepted: true, reasonCode: 'OK' });
    const moved = runtime.getSnapshot().control.squads.find((squad) => squad.squadId === spawnedId)!;
    expect(pointDistance(moved.position, start)).toBeGreaterThan(0);
    expect(pointDistance(moved.position, G3_RESERVE_ANCHOR)).toBeGreaterThan(0);
  });
});

describe('G3 Simulation-owned reinforcement authority', () => {
  it('atomically spends three RED CP, consumes one pool slot, and spawns only in Supply Area', () => {
    const harness = reinforcementHarness();
    const before = harness.reinforcement.getResourceView(
      harness.simulation.getControlSnapshot(),
      { reinforcementCpCostDelta: 0, cpRegenMultiplier: 1, reinforcementCooldownMultiplier: 1 },
      harness.observation,
    );
    const result = harness.reinforcement.execute({
      commandId: 'reinforce-infantry-1',
      role: 'infantry',
      tick: 0,
      simulation: harness.simulation,
      observation: harness.observation,
      modifiers: { reinforcementCpCostDelta: 0, cpRegenMultiplier: 1, reinforcementCooldownMultiplier: 1 },
    });
    const after = harness.reinforcement.getResourceView(
      harness.simulation.getControlSnapshot(),
      { reinforcementCpCostDelta: 0, cpRegenMultiplier: 1, reinforcementCooldownMultiplier: 1 },
      createDefenseAIObservation(harness.simulation.getObservation('RED'), harness.plans),
    );
    expect(result).toMatchObject({ accepted: true, reasonCode: 'OK' });
    expect(before.commandPoints).toBe(5);
    expect(after.commandPoints).toBe(2);
    expect(after.reinforcementPool.infantry).toBe(1);
    expect(after.reinforcementCooldownRemainingSeconds).toBe(12);

    const spawnedId = result.affectedEntityIds?.[0];
    const spawned = harness.simulation.getControlSnapshot().squads.find((squad) => squad.squadId === spawnedId);
    expect(spawned).toBeDefined();
    expect(pointDistance(spawned!.position, G3_SUPPLY_AREA.center)).toBeLessThanOrEqual(G3_SUPPLY_AREA.radius);
    expect(pointDistance(spawned!.position, FRONTIER_VILLAGE_MAP.objectives.COMMAND.position))
      .toBeGreaterThan(FRONTIER_VILLAGE_MAP.objectives.COMMAND.radius);
    expect(harness.trace.getAll().some((event) => event.kind === 'REINFORCEMENT_SPAWNED')).toBe(true);
  });

  it('uses Barracks +1 cost without granting the AI free CP', () => {
    const harness = reinforcementHarness();
    const result = harness.reinforcement.execute({
      commandId: 'barracks-lost-cost',
      role: 'shield',
      tick: 0,
      simulation: harness.simulation,
      observation: harness.observation,
      modifiers: { reinforcementCpCostDelta: 1, cpRegenMultiplier: 1, reinforcementCooldownMultiplier: 1 },
    });
    expect(result.accepted).toBe(true);
    expect(harness.simulation.getControlSnapshot().commandPoints.RED.current).toBe(1);
    expect(harness.simulation.getControlSnapshot().commandPoints.BLUE.current).toBe(5);
  });

  it('uses Granary 1.5x cooldown and Workshop 0.8x regen directly from G2 modifiers', () => {
    const harness = reinforcementHarness();
    const modifiers = {
      reinforcementCpCostDelta: 0,
      cpRegenMultiplier: 0.8,
      reinforcementCooldownMultiplier: 1.5,
    };
    expect(harness.reinforcement.execute({
      commandId: 'granary-workshop-lost',
      role: 'archer',
      tick: 0,
      simulation: harness.simulation,
      observation: harness.observation,
      modifiers,
    }).accepted).toBe(true);
    const view = harness.reinforcement.getResourceView(
      harness.simulation.getControlSnapshot(),
      modifiers,
      createDefenseAIObservation(harness.simulation.getObservation('RED'), harness.plans),
    );
    expect(view.reinforcementCooldownRemainingSeconds).toBe(18);
    expect(view.commandPointRegenPerSecond).toBeCloseTo(0.4, 8);
  });

  it('rejects unsafe Supply without spending CP, consuming pool, or starting cooldown', () => {
    const harness = reinforcementHarness();
    const unsafe = unsafeAtSupply(harness.observation);
    const modifiers = { reinforcementCpCostDelta: 0, cpRegenMultiplier: 1, reinforcementCooldownMultiplier: 1 };
    const before = harness.reinforcement.getResourceView(
      harness.simulation.getControlSnapshot(), modifiers, unsafe,
    );
    const result = harness.reinforcement.execute({
      commandId: 'unsafe-supply',
      role: 'spearman',
      tick: 0,
      simulation: harness.simulation,
      observation: unsafe,
      modifiers,
    });
    const after = harness.reinforcement.getResourceView(
      harness.simulation.getControlSnapshot(), modifiers, unsafe,
    );
    expect(result).toMatchObject({ accepted: false, reasonCode: 'SUPPLY_AREA_UNSAFE' });
    expect(after.commandPoints).toBe(before.commandPoints);
    expect(after.reinforcementPool).toEqual(before.reinforcementPool);
    expect(after.reinforcementCooldownRemainingSeconds).toBe(0);
  });

  it('rejects cooldown requests atomically after a legal spawn', () => {
    const harness = reinforcementHarness();
    const modifiers = { reinforcementCpCostDelta: 0, cpRegenMultiplier: 1, reinforcementCooldownMultiplier: 1 };
    expect(harness.reinforcement.execute({
      commandId: 'first-spawn', role: 'infantry', tick: 0,
      simulation: harness.simulation, observation: harness.observation, modifiers,
    }).accepted).toBe(true);
    const before = harness.reinforcement.getResourceView(
      harness.simulation.getControlSnapshot(), modifiers,
      createDefenseAIObservation(harness.simulation.getObservation('RED'), harness.plans),
    );
    const result = harness.reinforcement.execute({
      commandId: 'cooldown-block', role: 'spearman', tick: 1,
      simulation: harness.simulation,
      observation: createDefenseAIObservation(harness.simulation.getObservation('RED'), harness.plans),
      modifiers,
    });
    const after = harness.reinforcement.getResourceView(
      harness.simulation.getControlSnapshot(), modifiers,
      createDefenseAIObservation(harness.simulation.getObservation('RED'), harness.plans),
    );
    expect(result).toMatchObject({ accepted: false, reasonCode: 'REINFORCEMENT_COOLDOWN' });
    expect(after.commandPoints).toBe(before.commandPoints);
    expect(after.reinforcementPool).toEqual(before.reinforcementPool);
  });

  it('rejects an exhausted role pool without spending additional CP', () => {
    const harness = reinforcementHarness();
    const modifiers = { reinforcementCpCostDelta: 0, cpRegenMultiplier: 1, reinforcementCooldownMultiplier: 1 };
    const first = harness.reinforcement.execute({
      commandId: 'pool-infantry-1', role: 'infantry', tick: 0,
      simulation: harness.simulation, observation: harness.observation, modifiers,
    });
    expect(first.accepted).toBe(true);
    const firstSquadId = first.affectedEntityIds?.[0];
    expect(firstSquadId).toBeDefined();
    expect(harness.simulation.createCommandPort('ai-defense-v0').issue('clear-supply-slot', {
      kind: 'MOVE', squadId: firstSquadId!, target: { ...G3_RESERVE_ANCHOR },
    })).toBeNull();
    harness.simulation.systemRegenerateCommandPoints('RED', 3);
    for (let index = 0; index < 240; index += 1) harness.simulation.step();
    const refreshed = createDefenseAIObservation(harness.simulation.getObservation('RED'), harness.plans);
    expect(harness.reinforcement.execute({
      commandId: 'pool-infantry-2', role: 'infantry', tick: 240,
      simulation: harness.simulation, observation: refreshed, modifiers,
    }).accepted).toBe(true);
    const beforeRejected = harness.simulation.getControlSnapshot().commandPoints.RED.current;
    const rejected = harness.reinforcement.execute({
      commandId: 'pool-infantry-empty', role: 'infantry', tick: 241,
      simulation: harness.simulation,
      observation: createDefenseAIObservation(harness.simulation.getObservation('RED'), harness.plans),
      modifiers,
    });
    expect(rejected).toMatchObject({ accepted: false, reasonCode: 'ROLE_POOL_EMPTY' });
    expect(harness.simulation.getControlSnapshot().commandPoints.RED.current).toBe(beforeRejected);
    expect(harness.reinforcement.getResourceView(
      harness.simulation.getControlSnapshot(), modifiers,
      createDefenseAIObservation(harness.simulation.getObservation('RED'), harness.plans),
    ).reinforcementPool.infantry).toBe(0);
  });

  it('rejects insufficient CP atomically without consuming a reserve slot', () => {
    const harness = reinforcementHarness();
    expect(harness.simulation.systemTrySpendCommandPoints('RED', 4)).toBe(true);
    const modifiers = { reinforcementCpCostDelta: 0, cpRegenMultiplier: 1, reinforcementCooldownMultiplier: 1 };
    const before = harness.reinforcement.getResourceView(
      harness.simulation.getControlSnapshot(), modifiers, harness.observation,
    );
    const rejected = harness.reinforcement.execute({
      commandId: 'insufficient-cp', role: 'shield', tick: 0,
      simulation: harness.simulation, observation: harness.observation, modifiers,
    });
    const after = harness.reinforcement.getResourceView(
      harness.simulation.getControlSnapshot(), modifiers, harness.observation,
    );
    expect(rejected).toMatchObject({ accepted: false, reasonCode: 'NOT_ENOUGH_RESOURCE' });
    expect(after.commandPoints).toBe(before.commandPoints);
    expect(after.reinforcementPool).toEqual(before.reinforcementPool);
  });

  it('moves a spawned reinforcement physically through the same G1 Gameplay Command port', () => {
    const harness = reinforcementHarness();
    const modifiers = { reinforcementCpCostDelta: 0, cpRegenMultiplier: 1, reinforcementCooldownMultiplier: 1 };
    const result = harness.reinforcement.execute({
      commandId: 'physical-spawn', role: 'infantry', tick: 0,
      simulation: harness.simulation, observation: harness.observation, modifiers,
    });
    const squadId = result.affectedEntityIds?.[0];
    expect(squadId).toBeDefined();
    const start = harness.simulation.getControlSnapshot().squads.find((squad) => squad.squadId === squadId)!.position;
    const redPort = harness.simulation.createCommandPort('ai-defense-v0');
    expect(redPort.issue('move-reinforcement', {
      kind: 'MOVE',
      squadId: squadId!,
      target: { ...G3_RESERVE_ANCHOR },
    })).toBeNull();
    harness.simulation.step();
    const commandResult = harness.simulation.drainCommandResults().find((entry) => entry.commandId === 'move-reinforcement');
    expect(commandResult).toMatchObject({ accepted: true, reasonCode: 'OK' });
    for (let index = 0; index < 10; index += 1) harness.simulation.step();
    const moved = harness.simulation.getControlSnapshot().squads.find((squad) => squad.squadId === squadId)!;
    expect(pointDistance(moved.position, start)).toBeGreaterThan(0);
    expect(pointDistance(moved.position, G3_RESERVE_ANCHOR)).toBeGreaterThan(0);
  });

  it('rejects a wrong-faction command through the shared G1 authority boundary', () => {
    const harness = reinforcementHarness();
    const bluePort = harness.simulation.createCommandPort('local-player');
    expect(bluePort.issue('blue-orders-red', {
      kind: 'HOLD', squadId: 'red-shield-command',
    })).toBeNull();
    harness.simulation.step();
    expect(harness.simulation.drainCommandResults().find((result) => result.commandId === 'blue-orders-red'))
      .toMatchObject({ accepted: false, reasonCode: 'WRONG_FACTION' });
  });
});
