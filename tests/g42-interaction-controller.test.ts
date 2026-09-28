import { describe, expect, it } from 'vitest';
import type { ActorBoundCommandPort } from '../src/game/g1/ControlSimulation';
import { findGroundPath, isGroundPointWalkable, type GroundNavigationMap } from '../src/game/g1/groundNavigation';
import { normalizeWorldTapIntent } from '../src/game/g1/inputIntents';
import { G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import type {
  CommandResult,
  GameplayCommand,
  GameplayRole,
  Point,
  SquadState,
  VillageControlState,
} from '../src/game/g1/types';
import { FRONTIER_VILLAGE_MAP } from '../src/game/g2/FrontierVillageMap';
import type { ObjectiveId, ObjectiveObservationView, PublicObjectiveView } from '../src/game/g2/types';
import { G3_DEFAULT_NORTH_WEST_CONFIG } from '../src/game/g3/G3DefenseConfig';
import { G3_ATTACKER_ROSTER } from '../src/game/g3/G3DefenseFixture';
import {
  accumulateG42PointerMovement,
  classifyG42PointerRelease,
  G42InteractionController,
  G42_SELECTION_HIT_PROXY_PX,
  resolveG42HitPriority,
  type G42RosterEntry,
} from '../src/game/g4/G42InteractionController';
import { G4HalfRuntime } from '../src/game/g4/G4HalfRuntime';

const OPEN_NAVIGATION: Readonly<GroundNavigationMap> = Object.freeze({
  bounds: { width: 1_000, height: 1_000 },
  playableArea: [
    { x: 0, y: 0 },
    { x: 1_000, y: 0 },
    { x: 1_000, y: 1_000 },
    { x: 0, y: 1_000 },
  ],
  obstacles: [],
  gridSize: 20,
});

const G42_ROSTER: readonly G42RosterEntry[] = Object.freeze(G3_ATTACKER_ROSTER.map((entry) => Object.freeze({
  squadId: entry.squadId,
  role: entry.role,
  defaultGroup: entry.deployment,
})));

interface RecordedCommand {
  commandId: string;
  command: GameplayCommand;
}

interface InteractionHarness {
  controller: G42InteractionController;
  mutable: {
    state: VillageControlState;
    observation: ObjectiveObservationView;
  };
  issued: RecordedCommand[];
}

describe('G4.2 preparation groups and selection presets', () => {
  it('[G42-36-01] default preparation creates the frozen 3+3 groups', () => {
    const { controller } = createHarness();
    const state = controller.getInteractionState();
    expect(state.groups.PRIMARY).toEqual([
      'blue-infantry-primary-1',
      'blue-spearman-primary',
      'blue-archer-primary',
    ]);
    expect(state.groups.SECONDARY).toEqual([
      'blue-infantry-secondary-2',
      'blue-archer-secondary',
      'blue-shield-secondary',
    ]);
    expect(new Set([...state.groups.PRIMARY, ...state.groups.SECONDARY]).size).toBe(6);
    expect(Object.isFrozen(state.groups.PRIMARY)).toBe(true);
  });

  it('[G42-36-02] player can move one squad between groups', () => {
    const { controller } = createHarness();
    expect(controller.moveSquadToGroup('blue-archer-primary', 'SECONDARY')).toBe(true);
    expect(controller.getInteractionState().groups.PRIMARY).toHaveLength(2);
    expect(controller.getInteractionState().groups.SECONDARY).toHaveLength(4);
    expect(controller.getGroupForSquad('blue-archer-primary')).toBe('SECONDARY');
  });

  it('[G42-36-03] each active group keeps at least one squad', () => {
    const primary = createHarness().controller;
    expect(primary.moveSquadToGroup('blue-infantry-primary-1', 'SECONDARY')).toBe(true);
    expect(primary.moveSquadToGroup('blue-spearman-primary', 'SECONDARY')).toBe(true);
    expect(primary.moveSquadToGroup('blue-archer-primary', 'SECONDARY')).toBe(false);
    expect(primary.getInteractionState().groups.PRIMARY).toEqual(['blue-archer-primary']);

    const secondary = createHarness().controller;
    expect(secondary.moveSquadToGroup('blue-infantry-secondary-2', 'PRIMARY')).toBe(true);
    expect(secondary.moveSquadToGroup('blue-archer-secondary', 'PRIMARY')).toBe(true);
    expect(secondary.moveSquadToGroup('blue-shield-secondary', 'PRIMARY')).toBe(false);
    expect(secondary.getInteractionState().groups.SECONDARY).toEqual(['blue-shield-secondary']);
  });

  it('[G42-36-04] Primary group quick select works', () => {
    const { controller } = createHarness();
    expect(controller.selectPreset('PRIMARY')).toEqual(controller.getInteractionState().groups.PRIMARY);
    expect(controller.getInteractionState()).toMatchObject({
      selectionKind: 'GROUP', activeSelectionPreset: 'PRIMARY',
    });
  });

  it('[G42-36-05] Secondary group quick select works', () => {
    const { controller } = createHarness();
    expect(controller.selectPreset('SECONDARY')).toEqual(controller.getInteractionState().groups.SECONDARY);
    expect(controller.getInteractionState()).toMatchObject({
      selectionKind: 'GROUP', activeSelectionPreset: 'SECONDARY',
    });
  });

  it('[G42-36-06] All quick select selects every living player squad', () => {
    const { controller } = createHarness();
    expect(controller.selectPreset('ALL')).toHaveLength(6);
    expect(controller.getInteractionState()).toMatchObject({
      selectionKind: 'GROUP', activeSelectionPreset: 'ALL',
    });
  });

  it('[G42-36-07] single squad selection overrides group selection', () => {
    const { controller } = createHarness();
    controller.selectPreset('PRIMARY');
    expect(controller.selectSquad('blue-archer-primary')).toBe(true);
    expect(controller.getInteractionState()).toMatchObject({
      selectionKind: 'SQUAD',
      activeSelectionPreset: 'NONE',
      selectedSquadIds: ['blue-archer-primary'],
    });
  });
});

describe('G4.2 contextual and multi-squad command dispatch', () => {
  it('[G42-36-08] ground click dispatches MOVE without a MOVE mode', () => {
    const { controller, issued } = createHarness();
    controller.selectPreset('PRIMARY');
    const result = controller.issueContextualOrder({ kind: 'GROUND', position: { x: 500, y: 500 } });
    expect(result).toMatchObject({ orderKind: 'MOVE', acceptedCount: 0, rejectedCount: 0, pendingCount: 3 });
    expect(result!.perSquadResults.every((entry) => entry.status === 'PENDING' && entry.accepted === null)).toBe(true);
    expect(issued.map((entry) => entry.command.kind)).toEqual(['MOVE', 'MOVE', 'MOVE']);
  });

  it('[G42-36-09] enemy click dispatches ATTACK without an ATTACK mode', () => {
    const { controller, issued } = createHarness();
    controller.selectPreset('PRIMARY');
    const result = controller.issueContextualOrder({ kind: 'ENEMY_SQUAD', squadId: 'red-shield-test' });
    expect(result).toMatchObject({ orderKind: 'ATTACK', acceptedCount: 0, rejectedCount: 0, pendingCount: 3 });
    expect(issued.map((entry) => entry.command)).toEqual(controller.getInteractionState().selectedSquadIds.map((squadId) => ({
      kind: 'ATTACK', squadId, targetSquadId: 'red-shield-test',
    })));
  });

  it('[G42-36-10] enemy objective click dispatches an Objective Order without direct capture mutation', () => {
    const { controller, mutable, issued } = createHarness();
    controller.selectPreset('PRIMARY');
    const before = structuredClone(objective(mutable.observation, 'BARRACKS'));
    const result = controller.issueContextualOrder({ kind: 'OBJECTIVE', objectiveId: 'BARRACKS' });
    expect(result).toMatchObject({ orderKind: 'OBJECTIVE_ATTACK', acceptedCount: 0, rejectedCount: 0, pendingCount: 3 });
    expect(issued.every((entry) => entry.command.kind === 'MOVE')).toBe(true);
    expect(objective(mutable.observation, 'BARRACKS')).toEqual(before);
  });

  it('[G42-36-11] friendly objective click dispatches defend movement', () => {
    const harness = createHarness();
    harness.mutable.observation = withObjectiveOwner(harness.mutable.observation, 'BARRACKS', 'BLUE');
    harness.controller.selectPreset('PRIMARY');
    const result = harness.controller.issueContextualOrder({ kind: 'OBJECTIVE', objectiveId: 'BARRACKS' });
    expect(result).toMatchObject({ orderKind: 'OBJECTIVE_DEFEND', acceptedCount: 0, rejectedCount: 0, pendingCount: 3 });
    expect(harness.issued.every((entry) => entry.command.kind === 'MOVE')).toBe(true);
  });

  it('[G42-OBJECTIVE-01] a valid current blocker is not overwritten by MOVE or HOLD every tick', () => {
    const harness = createHarness();
    harness.controller.selectSquad('blue-archer-primary');
    harness.controller.issueContextualOrder({ kind: 'OBJECTIVE', objectiveId: 'BARRACKS' });
    expect(harness.issued).toHaveLength(1);

    const barracks = objective(harness.mutable.observation, 'BARRACKS');
    const squad = harness.mutable.state.squads.find((candidate) => candidate.squadId === 'blue-archer-primary')!;
    const blocker = harness.mutable.state.squads.find((candidate) => candidate.squadId === 'red-shield-test')!;
    squad.position = { ...barracks.position };
    squad.order = 'ATTACKING';
    squad.path = [];
    squad.target = { kind: 'SQUAD', squadId: blocker.squadId };
    blocker.position = { x: barracks.position.x + 20, y: barracks.position.y };
    harness.mutable.observation = createObservation(harness.mutable.state.squads);

    for (let tick = 0; tick < 20; tick += 1) harness.controller.updateObjectiveOrders();
    expect(harness.issued).toHaveLength(1);
  });

  it('[G42-36-12] HOLD works for a group', () => {
    const { controller, issued } = createHarness();
    controller.selectPreset('PRIMARY');
    const result = controller.issueHold();
    expect(result).toMatchObject({ orderKind: 'HOLD', acceptedCount: 0, rejectedCount: 0, pendingCount: 3 });
    expect(issued.map((entry) => entry.command.kind)).toEqual(['HOLD', 'HOLD', 'HOLD']);
  });

  it('[G42-36-13] RETREAT works for a group', () => {
    const { controller, issued } = createHarness();
    controller.selectPreset('SECONDARY');
    const result = controller.issueRetreat();
    expect(result).toMatchObject({ orderKind: 'RETREAT', acceptedCount: 0, rejectedCount: 0, pendingCount: 3 });
    expect(issued.map((entry) => entry.command.kind)).toEqual(['RETREAT', 'RETREAT', 'RETREAT']);
  });

  it('[G42-36-14] group command produces unique ids, then resolves pending results from Simulation', () => {
    const runtime = new G4HalfRuntime({
      config: G3_DEFAULT_NORTH_WEST_CONFIG,
      timingProfile: 'PLAYABILITY_TIMING_CANDIDATE_A',
      aiEnabled: false,
    });
    runtime.startEarly();
    const controller = new G42InteractionController({
      commandPort: runtime.createPlayerCommandPort(),
      getControlSnapshot: () => runtime.getSnapshot().runtime.control,
      getObservation: () => runtime.getPlayerObservation(),
      navigationMap: FRONTIER_VILLAGE_MAP.groundNavigation,
      roster: G42_ROSTER,
    });
    controller.selectPreset('ALL');
    const pending = controller.issueHold()!;
    const ids = pending.perSquadResults.map((entry) => entry.commandId);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
    expect(pending).toMatchObject({ acceptedCount: 0, rejectedCount: 0, pendingCount: 6 });
    expect(pending.perSquadResults.every((entry) => entry.status === 'PENDING' && entry.accepted === null)).toBe(true);
    expect(pending.perSquadResults.map((entry) => entry.squadId)).toEqual(controller.getInteractionState().selectedSquadIds);

    runtime.step();
    const resolved = controller.consumeResults(runtime.drainCommandResults());
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({
      operationId: pending.operationId,
      acceptedCount: 6,
      rejectedCount: 0,
      pendingCount: 0,
    });
    expect(resolved[0]!.perSquadResults.every((entry) => entry.status === 'ACCEPTED' && entry.accepted === true)).toBe(true);
  });

  it('[G42-36-15] one rejected squad does not reject the rest of the group', () => {
    const { controller, issued } = createHarness({ rejectSquadId: 'blue-spearman-primary' });
    controller.selectPreset('PRIMARY');
    const pending = controller.issueHold()!;
    expect(pending).toMatchObject({ acceptedCount: 0, rejectedCount: 1, pendingCount: 2 });
    expect(pending.perSquadResults.find((entry) => entry.squadId === 'blue-spearman-primary'))
      .toMatchObject({ accepted: false, queued: false, reasonCode: 'COMMAND_NOT_ALLOWED' });
    expect(issued).toHaveLength(3);
    const acceptedResults: CommandResult[] = pending.perSquadResults
      .filter((entry) => entry.status === 'PENDING')
      .map((entry) => ({
        accepted: true,
        commandId: entry.commandId,
        reasonCode: 'OK',
        debugMessage: 'Accepted by the fixed-step authority.',
        appliedTick: 1,
      }));
    const resolved = controller.consumeResults(acceptedResults);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({
      operationId: pending.operationId,
      acceptedCount: 2,
      rejectedCount: 1,
      pendingCount: 0,
    });
  });

  it('[G42-36-16] group MOVE generates distinct, legal, reachable spread destinations', () => {
    const { controller, mutable } = createHarness();
    controller.selectPreset('PRIMARY');
    const target = { x: 500, y: 500 };
    const result = controller.issueContextualOrder({ kind: 'GROUND', position: target })!;
    const destinations = result.perSquadResults.map((entry) => entry.target as Point);
    expect(new Set(destinations.map(pointKey)).size).toBe(3);
    result.perSquadResults.forEach((entry) => {
      const squad = mutable.state.squads.find((candidate) => candidate.squadId === entry.squadId)!;
      const destination = entry.target as Point;
      const clearance = G1_ROLE_DEFINITIONS[squad.role].radius;
      expect(isGroundPointWalkable(OPEN_NAVIGATION, destination, clearance)).toBe(true);
      expect(findGroundPath(OPEN_NAVIGATION, squad.position, destination, clearance).length).toBeGreaterThan(0);
      expect(distance(destination, target)).toBeLessThanOrEqual(30 + 1e-8);
    });
  });

  it('[G42-36-17] group Objective destinations do not overlap exactly', () => {
    const { controller, mutable } = createHarness();
    controller.selectPreset('PRIMARY');
    const result = controller.issueContextualOrder({ kind: 'OBJECTIVE', objectiveId: 'BARRACKS' })!;
    const destinations = result.perSquadResults.map((entry) => entry.target as Point);
    const barracks = objective(mutable.observation, 'BARRACKS');
    expect(new Set(destinations.map(pointKey)).size).toBe(3);
    expect(destinations.every((point) => distance(point, barracks.position) < barracks.radius)).toBe(true);
  });

  it('[G42-36-18] dead squad is excluded when a group preset refreshes', () => {
    const { controller, mutable } = createHarness();
    controller.selectPreset('PRIMARY');
    const dead = mutable.state.squads.find((squad) => squad.squadId === 'blue-spearman-primary')!;
    dead.alive = false;
    dead.hp = 0;
    dead.order = 'DEAD';
    expect(controller.getInteractionState().selectedSquadIds).toEqual([
      'blue-infantry-primary-1', 'blue-archer-primary',
    ]);
  });
});

describe('G4.2 touch-sized hit, input priority, and pointer semantics', () => {
  it('[G42-36-19] selection hit proxy is larger than the maximum 32px visual representation', () => {
    expect(G42_SELECTION_HIT_PROXY_PX).toBeGreaterThanOrEqual(48);
    expect(G42_SELECTION_HIT_PROXY_PX).toBeGreaterThan(32);
  });

  it('[G42-36-20] camera drag does not issue a contextual command', () => {
    const { controller, issued } = createHarness();
    controller.selectPreset('PRIMARY');
    const release = classifyG42PointerRelease(9, false);
    if (release === 'WORLD_TAP') controller.issueContextualOrder({ kind: 'GROUND', position: { x: 500, y: 500 } });
    expect(release).toBe('CAMERA_DRAG');
    expect(issued).toHaveLength(0);
  });

  it('[G42-POINTER-01] peak pointer travel remains a drag after returning near the origin', () => {
    const origin = { x: 100, y: 100 };
    let maximum = accumulateG42PointerMovement(0, origin, { x: 124, y: 100 });
    maximum = accumulateG42PointerMovement(maximum, origin, { x: 101, y: 100 });
    expect(maximum).toBe(24);
    expect(classifyG42PointerRelease(maximum, false)).toBe('CAMERA_DRAG');
  });

  it('[G42-36-21] UI tap is consumed before every world hit candidate', () => {
    const resolved = resolveG42HitPriority({
      uiConsumed: true,
      ownSquadId: 'blue-archer-primary',
      visibleEnemySquadId: 'red-shield-test',
      objectiveId: 'BARRACKS',
      ground: { x: 500, y: 500 },
    });
    expect(classifyG42PointerRelease(0, true)).toBe('UI');
    expect(resolved).toEqual({ kind: 'UI' });

    expect(resolveG42HitPriority({
      uiConsumed: false,
      ownSquadId: 'blue-archer-primary',
      visibleEnemySquadId: 'red-shield-test',
      objectiveId: 'BARRACKS',
      ground: { x: 500, y: 500 },
    })).toEqual({ kind: 'OWN_SQUAD', squadId: 'blue-archer-primary' });
    expect(resolveG42HitPriority({
      uiConsumed: false,
      visibleEnemySquadId: 'red-shield-test',
      objectiveId: 'BARRACKS',
      ground: { x: 500, y: 500 },
    })).toEqual({ kind: 'ENEMY_SQUAD', squadId: 'red-shield-test' });
    expect(resolveG42HitPriority({
      uiConsumed: false,
      objectiveId: 'BARRACKS',
      ground: { x: 500, y: 500 },
    })).toEqual({ kind: 'OBJECTIVE', objectiveId: 'BARRACKS' });
    expect(resolveG42HitPriority({
      uiConsumed: false,
      ground: { x: 500, y: 500 },
    })).toEqual({ kind: 'GROUND', position: { x: 500, y: 500 } });
  });

  it('[G42-36-22] mouse and touch contextual command semantics are identical', () => {
    const issueWith = (pointerType: 'mouse' | 'touch'): GameplayCommand[] => {
      const { controller, issued } = createHarness();
      controller.selectPreset('PRIMARY');
      const intent = normalizeWorldTapIntent(
        { clientX: 500, clientY: 500, pointerType },
        (clientX, clientY) => ({ x: clientX, y: clientY }),
      );
      if (intent.kind !== 'WORLD_TAP') throw new Error('Expected normalized WORLD_TAP.');
      controller.issueContextualOrder({ kind: 'GROUND', position: intent.position });
      return issued.map((entry) => structuredClone(entry.command));
    };
    expect(issueWith('mouse')).toEqual(issueWith('touch'));
  });
});

function createHarness(options: { rejectSquadId?: string } = {}): InteractionHarness {
  const blue = G42_ROSTER.map((entry, index) => createSquad(
    entry.squadId,
    entry.role,
    'BLUE',
    { x: 130 + (index % 3) * 45, y: entry.defaultGroup === 'PRIMARY' ? 130 : 230 },
    entry.defaultGroup === 'PRIMARY' ? { x: 100, y: 100 } : { x: 100, y: 250 },
  ));
  const red = createSquad('red-shield-test', 'shield', 'RED', { x: 540, y: 500 }, { x: 850, y: 850 });
  const mutable = {
    state: {
      tick: 0,
      fixedStepSeconds: 0.05,
      commandPoints: {
        BLUE: { initial: 5, current: 5, max: 10 },
        RED: { initial: 5, current: 5, max: 10 },
      },
      squads: [...blue, red],
    } satisfies VillageControlState,
    observation: createObservation([...blue, red]),
  };
  const issued: RecordedCommand[] = [];
  const port: ActorBoundCommandPort = {
    actorId: 'local-player',
    faction: 'BLUE',
    getCurrentTick: () => mutable.state.tick,
    issue: (commandId, command): CommandResult | null => {
      issued.push({ commandId, command: cloneCommand(command) });
      if (command.squadId !== options.rejectSquadId) return null;
      return {
        accepted: false,
        commandId,
        reasonCode: 'COMMAND_NOT_ALLOWED',
        debugMessage: 'Injected stale-state rejection for partial group dispatch test.',
        appliedTick: mutable.state.tick,
      };
    },
  };
  const controller = new G42InteractionController({
    commandPort: port,
    getControlSnapshot: () => mutable.state,
    getObservation: () => mutable.observation,
    navigationMap: OPEN_NAVIGATION,
    roster: G42_ROSTER,
  });
  return { controller, mutable, issued };
}

function createSquad(
  squadId: string,
  role: GameplayRole,
  faction: 'BLUE' | 'RED',
  position: Point,
  rally: Point,
): SquadState {
  const maxHp = G1_ROLE_DEFINITIONS[role].maxHp;
  return {
    squadId,
    memberIds: [`${squadId}-member`],
    faction,
    role,
    alive: true,
    hp: maxHp,
    maxHp,
    position: { ...position },
    order: 'IDLE',
    path: [],
    target: null,
    holdAnchor: null,
    rally: { ...rally },
    cooldown: 0,
  };
}

function createObservation(squads: readonly SquadState[]): ObjectiveObservationView {
  return {
    observerFaction: 'BLUE',
    tick: 0,
    halfStatus: 'ACTIVE',
    objectives: (Object.keys(FRONTIER_VILLAGE_MAP.objectives) as ObjectiveId[]).map((id): PublicObjectiveView => {
      const definition = FRONTIER_VILLAGE_MAP.objectives[id];
      return {
        id,
        kind: definition.kind,
        owner: 'RED',
        capturingFaction: null,
        progressSeconds: 0,
        captureSeconds: definition.captureSeconds,
        captureProgress: 0,
        contested: false,
        status: 'DEFENDER_CONTROLLED',
        position: { ...definition.position },
        radius: definition.radius,
      };
    }),
    squads: squads.map((squad) => ({
      ...structuredClone(squad),
      visibility: squad.faction === 'BLUE' ? 'OWN' as const : 'VISIBLE_ENEMY' as const,
    })),
  };
}

function withObjectiveOwner(
  observation: Readonly<ObjectiveObservationView>,
  objectiveId: ObjectiveId,
  owner: 'BLUE' | 'RED',
): ObjectiveObservationView {
  return {
    ...observation,
    objectives: observation.objectives.map((candidate) => candidate.id === objectiveId
      ? {
        ...candidate,
        owner,
        status: owner === 'BLUE' ? 'ATTACKER_CONTROLLED' as const : 'DEFENDER_CONTROLLED' as const,
      }
      : candidate),
  };
}

function objective(observation: Readonly<ObjectiveObservationView>, objectiveId: ObjectiveId): Readonly<PublicObjectiveView> {
  const found = observation.objectives.find((candidate) => candidate.id === objectiveId);
  if (!found) throw new Error(`Missing objective ${objectiveId}.`);
  return found;
}

function cloneCommand(command: GameplayCommand): GameplayCommand {
  return command.kind === 'MOVE' ? { ...command, target: { ...command.target } } : { ...command };
}

function pointKey(point: Readonly<Point>): string {
  return `${point.x.toFixed(6)},${point.y.toFixed(6)}`;
}

function distance(left: Readonly<Point>, right: Readonly<Point>): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}
