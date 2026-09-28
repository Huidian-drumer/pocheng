import { describe, expect, it } from 'vitest';
import type { ActorBoundCommandPort } from '../src/game/g1/ControlSimulation';
import type { GroundNavigationMap } from '../src/game/g1/groundNavigation';
import { G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import type {
  CommandResult,
  GameplayCommand,
  Point,
  SquadState,
  VillageControlState,
} from '../src/game/g1/types';
import { FRONTIER_VILLAGE_MAP } from '../src/game/g2/FrontierVillageMap';
import type {
  ObjectiveId,
  ObjectiveObservationView,
  PublicObjectiveView,
  RallyId,
} from '../src/game/g2/types';
import { G3_ATTACKER_ROSTER } from '../src/game/g3/G3DefenseFixture';
import {
  DeploymentBattleController,
  type DeploymentBattleRuntimePort,
} from '../src/game/g4/DeploymentBattleController';
import { G42InteractionController } from '../src/game/g4/G42InteractionController';

const OPEN_NAVIGATION: Readonly<GroundNavigationMap> = Object.freeze({
  bounds: { width: 1_280, height: 920 },
  playableArea: [
    { x: 0, y: 0 },
    { x: 1_280, y: 0 },
    { x: 1_280, y: 920 },
    { x: 0, y: 920 },
  ],
  obstacles: [],
  gridSize: 20,
});

const ROSTER = G3_ATTACKER_ROSTER.map(({ squadId, role }) => ({ squadId, role }));

describe('deployment battle reserve and interaction authority', () => {
  it('keeps the old G4.2 two-group invariant by default and opts out only for the prototype', () => {
    const runtime = new MockDeploymentRuntime();
    expect(() => new G42InteractionController({
      commandPort: runtime.createPlayerCommandPort(),
      getControlSnapshot: () => runtime.control,
      getObservation: () => runtime.getPlayerObservation(),
      navigationMap: OPEN_NAVIGATION,
      roster: ROSTER.map((entry) => ({ ...entry, defaultGroup: 'PRIMARY' })),
    })).toThrow(/each active Battle Group/);

    const prototypeController = new G42InteractionController({
      commandPort: runtime.createPlayerCommandPort(),
      getControlSnapshot: () => runtime.control,
      getObservation: () => runtime.getPlayerObservation(),
      navigationMap: OPEN_NAVIGATION,
      roster: ROSTER.map((entry) => ({ ...entry, defaultGroup: 'PRIMARY' })),
      enforceBattleGroups: false,
    });
    expect(prototypeController.getInteractionState().groups.PRIMARY).toHaveLength(6);
    expect(prototypeController.getInteractionState().groups.SECONDARY).toHaveLength(0);
  });

  it('starts with all six squads in reserve and no BLUE combat entity', () => {
    const { runtime, controller } = createHarness();
    expect(runtime.control.squads.filter((squad) => squad.faction === 'BLUE')).toHaveLength(0);
    expect(controller.getState()).toMatchObject({
      reserveCount: 6,
      deployedAliveCount: 0,
      deadCount: 0,
      totalCount: 6,
      rallyRemaining: 1,
    });
    expect(controller.getState().roles.map(({ role, remaining }) => [role, remaining])).toEqual([
      ['infantry', 2],
      ['spearman', 1],
      ['archer', 2],
      ['shield', 1],
    ]);
  });

  it('deploys exactly one squad, keeps the role selected while stock remains, and assigns the rally objective', () => {
    const { runtime, controller } = createHarness();
    const commandPointsBefore = structuredClone(runtime.control.commandPoints.BLUE);
    expect(controller.selectDeploymentRole('infantry')).toEqual({ accepted: true, reason: 'OK' });
    const deployed = controller.deploySelectedAt('NORTH_RALLY', { x: 100, y: 80 });
    expect(deployed).toMatchObject({
      accepted: true,
      squadId: 'blue-infantry-primary-1',
      targetObjectiveId: 'BARRACKS',
    });
    expect(controller.getState()).toMatchObject({
      mode: 'DEPLOY',
      selectedRole: 'infantry',
      reserveCount: 5,
      deployedAliveCount: 1,
      deadCount: 0,
    });
    expect(controller.getState().squadTasks).toContainEqual({
      squadId: 'blue-infantry-primary-1', objectiveId: 'BARRACKS',
    });
    expect(runtime.control.commandPoints.BLUE).toEqual(commandPointsBefore);
    expect(runtime.issued.at(-1)?.command.kind).toBe('MOVE');
  });

  it('does not spend reserve on inactive, invalid, or duplicate deployment commands', () => {
    const { runtime, controller } = createHarness();
    controller.selectDeploymentRole('infantry');
    expect(controller.deploySelectedAt('SOUTH_RALLY', { x: 100, y: 80 }))
      .toMatchObject({ accepted: false, reason: 'INACTIVE_RALLY' });
    expect(controller.deploySelectedAt('NORTH_RALLY', { x: -1, y: 80 }))
      .toMatchObject({ accepted: false, reason: 'COMMAND_REJECTED', authorityReasonCode: 'OUTSIDE_DEPLOYMENT_ZONE' });
    expect(controller.getState().reserveCount).toBe(6);

    const first = controller.deploySelectedAt('NORTH_RALLY', { x: 100, y: 80 }, 'same-pointer-command');
    expect(first.accepted).toBe(true);
    const duplicate = controller.deploySelectedAt('NORTH_RALLY', { x: 120, y: 80 }, 'same-pointer-command');
    expect(duplicate).toMatchObject({
      accepted: false,
      authorityReasonCode: 'DUPLICATE_COMMAND',
    });
    expect(controller.getState().reserveCount).toBe(5);
    expect(runtime.control.squads.filter((squad) => squad.faction === 'BLUE')).toHaveLength(1);
  });

  it('keeps deployment and rally selection mutually exclusive and supports cancel', () => {
    const { controller } = createHarness();
    controller.selectDeploymentRole('archer');
    expect(controller.getState()).toMatchObject({ mode: 'DEPLOY', selectedRole: 'archer' });
    expect(controller.cancelInteraction()).toEqual({ accepted: true, reason: 'OK' });
    expect(controller.getState()).toMatchObject({ mode: 'NONE', selectedRole: null });

    controller.selectDeploymentRole('shield');
    controller.deploySelectedAt('WEST_RALLY', { x: 80, y: 500 });
    expect(controller.beginRallySelection()).toEqual({ accepted: true, reason: 'OK' });
    expect(controller.getState()).toMatchObject({ mode: 'RALLY_TARGET', selectedRole: null });
    expect(controller.cancelInteraction()).toEqual({ accepted: true, reason: 'OK' });
    expect(controller.getState()).toMatchObject({ mode: 'NONE', rallyRemaining: 1 });
  });

  it('clears deployment mode when a role is exhausted', () => {
    const { controller } = createHarness();
    controller.selectDeploymentRole('shield');
    expect(controller.deploySelectedAt('WEST_RALLY', { x: 80, y: 500 }).accepted).toBe(true);
    expect(controller.getState()).toMatchObject({ mode: 'NONE', selectedRole: null });
    expect(controller.getState().roles.find((state) => state.role === 'shield')?.remaining).toBe(0);
    expect(controller.selectDeploymentRole('shield')).toEqual({ accepted: false, reason: 'ROLE_EXHAUSTED' });
  });
});

describe('deployment battle autonomous objectives and Rally semantics', () => {
  it('uses only public BLUE observation and moves once from a captured secondary to Command', () => {
    const { runtime, controller } = createHarness();
    controller.selectDeploymentRole('spearman');
    controller.deploySelectedAt('NORTH_RALLY', { x: 100, y: 80 });
    controller.update(); // applies the initial Barracks move
    const beforeCapture = runtime.issued.length;

    runtime.setObjectiveOwner('BARRACKS', 'BLUE');
    controller.update();
    const afterTransition = runtime.issued.length;
    expect(controller.getState().squadTasks).toContainEqual({
      squadId: 'blue-spearman-primary', objectiveId: 'COMMAND',
    });
    expect(afterTransition).toBeGreaterThan(beforeCapture);
    controller.update(); // applies Command move
    const afterApply = runtime.issued.length;
    for (let index = 0; index < 8; index += 1) controller.update();
    expect(runtime.issued.length).toBe(afterApply);
  });

  it('does not consume Rally for zero units, cancel, a friendly target, or rejected commands', () => {
    const { runtime, controller } = createHarness();
    expect(controller.beginRallySelection()).toEqual({ accepted: false, reason: 'NO_DEPLOYED_SQUADS' });
    expect(controller.getState().rallyRemaining).toBe(1);

    controller.selectDeploymentRole('shield');
    controller.deploySelectedAt('NORTH_RALLY', { x: 100, y: 80 });
    controller.update();
    controller.beginRallySelection();
    runtime.setObjectiveOwner('WORKSHOP', 'BLUE');
    expect(controller.chooseRallyTarget('WORKSHOP')).toMatchObject({
      accepted: false, reason: 'OBJECTIVE_ALREADY_CONTROLLED',
    });
    expect(controller.getState().rallyRemaining).toBe(1);

    runtime.setObjectiveOwner('WORKSHOP', 'RED');
    runtime.rejectNewCommands = true;
    expect(controller.chooseRallyTarget('WORKSHOP')).toMatchObject({
      accepted: false,
      pendingSquadCount: 1,
    });
    expect(controller.getState()).toMatchObject({ mode: 'RALLY_PENDING', rallyRemaining: 1 });
    controller.update();
    expect(controller.getState()).toMatchObject({ mode: 'RALLY_TARGET', rallyRemaining: 1 });
  });

  it('consumes Rally only after an authoritative acceptance and excludes future deployments', () => {
    const { runtime, controller } = createHarness();
    controller.selectDeploymentRole('infantry');
    controller.deploySelectedAt('NORTH_RALLY', { x: 100, y: 80 });
    controller.update();
    controller.beginRallySelection();
    const issued = controller.chooseRallyTarget('WORKSHOP');
    expect(issued).toMatchObject({ accepted: false, pendingSquadCount: 1 });
    expect(controller.getState()).toMatchObject({ mode: 'RALLY_PENDING', rallyRemaining: 1 });

    controller.update();
    expect(controller.getState()).toMatchObject({ mode: 'NONE', rallyRemaining: 0 });
    expect(controller.getState().squadTasks).toContainEqual({
      squadId: 'blue-infantry-primary-1', objectiveId: 'WORKSHOP',
    });

    // A later deployment receives the normal North route, not the earlier Rally target.
    controller.selectDeploymentRole('infantry');
    controller.deploySelectedAt('NORTH_RALLY', { x: 130, y: 80 });
    expect(controller.getState().squadTasks).toContainEqual({
      squadId: 'blue-infantry-secondary-2', objectiveId: 'BARRACKS',
    });
    expect(controller.beginRallySelection()).toEqual({ accepted: false, reason: 'RALLY_ALREADY_USED' });
    expect(runtime.control.squads.filter((squad) => squad.faction === 'BLUE')).toHaveLength(2);
  });

  it('maintains reserve + alive + dead = six after casualties', () => {
    const { runtime, controller } = createHarness();
    controller.selectDeploymentRole('infantry');
    controller.deploySelectedAt('NORTH_RALLY', { x: 100, y: 80 });
    controller.deploySelectedAt('WEST_RALLY', { x: 80, y: 500 });
    runtime.kill('blue-infantry-primary-1');
    const state = controller.getState();
    expect(state.reserveCount + state.deployedAliveCount + state.deadCount).toBe(6);
    expect(state).toMatchObject({ reserveCount: 4, deployedAliveCount: 1, deadCount: 1 });
  });
});

function createHarness(): { runtime: MockDeploymentRuntime; controller: DeploymentBattleController } {
  const runtime = new MockDeploymentRuntime();
  const controller = new DeploymentBattleController({
    runtime,
    navigationMap: OPEN_NAVIGATION,
    roster: ROSTER,
    activeRallies: ['NORTH_RALLY', 'WEST_RALLY'],
  });
  return { runtime, controller };
}

interface QueuedCommand {
  commandId: string;
  command: GameplayCommand;
  reject: boolean;
}

class MockDeploymentRuntime implements DeploymentBattleRuntimePort {
  public readonly control: VillageControlState = {
    tick: 0,
    fixedStepSeconds: 0.05,
    commandPoints: {
      BLUE: { initial: 5, current: 5, max: 10 },
      RED: { initial: 5, current: 5, max: 10 },
    },
    squads: [],
  };
  public readonly issued: QueuedCommand[] = [];
  public rejectNewCommands = false;
  private readonly queued: QueuedCommand[] = [];
  private readonly deploymentCommandIds = new Set<string>();
  private readonly objectiveOwner = new Map<ObjectiveId, 'BLUE' | 'RED'>([
    ['COMMAND', 'RED'],
    ['BARRACKS', 'RED'],
    ['WORKSHOP', 'RED'],
    ['GRANARY', 'RED'],
  ]);

  public getPhase() {
    return 'COMBAT' as const;
  }

  public getSnapshot() {
    return { runtime: { control: this.control } };
  }

  public getPlayerObservation(): ObjectiveObservationView {
    return {
      observerFaction: 'BLUE',
      tick: this.control.tick,
      halfStatus: 'ACTIVE',
      objectives: (Object.keys(FRONTIER_VILLAGE_MAP.objectives) as ObjectiveId[])
        .map((id): PublicObjectiveView => {
          const definition = FRONTIER_VILLAGE_MAP.objectives[id];
          const owner = this.objectiveOwner.get(id) ?? 'RED';
          return {
            id,
            kind: definition.kind,
            owner,
            capturingFaction: null,
            progressSeconds: 0,
            captureSeconds: definition.captureSeconds,
            captureProgress: 0,
            contested: false,
            status: owner === 'BLUE' ? 'ATTACKER_CONTROLLED' : 'DEFENDER_CONTROLLED',
            position: { ...definition.position },
            radius: definition.radius,
          };
        }),
      squads: this.control.squads.map((squad) => ({
        ...structuredClone(squad),
        visibility: squad.faction === 'BLUE' ? 'OWN' as const : 'VISIBLE_ENEMY' as const,
      })),
    };
  }

  public createPlayerCommandPort(): ActorBoundCommandPort {
    return {
      actorId: 'local-player',
      faction: 'BLUE',
      getCurrentTick: () => this.control.tick,
      issue: (commandId, command): null => {
        const queued = { commandId, command: cloneCommand(command), reject: this.rejectNewCommands };
        this.issued.push(queued);
        this.queued.push(queued);
        return null;
      },
    };
  }

  public drainCommandResults(): CommandResult[] {
    this.control.tick += 1;
    return this.queued.splice(0).map((queued): CommandResult => {
      if (!queued.reject) this.apply(queued.command);
      return {
        accepted: !queued.reject,
        commandId: queued.commandId,
        reasonCode: queued.reject ? 'COMMAND_NOT_ALLOWED' : 'OK',
        debugMessage: queued.reject ? 'Injected rejection.' : 'Applied by mock Simulation authority.',
        appliedTick: this.control.tick,
      };
    });
  }

  public deployCombatSquad(
    commandId: string,
    squadId: string,
    rallyId: RallyId,
    position: Point,
  ) {
    if (this.deploymentCommandIds.has(commandId)) return { accepted: false, reasonCode: 'DUPLICATE_COMMAND' };
    this.deploymentCommandIds.add(commandId);
    if (rallyId !== 'NORTH_RALLY' && rallyId !== 'WEST_RALLY') {
      return { accepted: false, reasonCode: 'INACTIVE_RALLY' };
    }
    if (position.x < 0 || position.y < 0) return { accepted: false, reasonCode: 'OUTSIDE_DEPLOYMENT_ZONE' };
    if (this.control.squads.some((squad) => squad.squadId === squadId)) {
      return { accepted: false, reasonCode: 'DUPLICATE_SQUAD' };
    }
    const roster = ROSTER.find((entry) => entry.squadId === squadId);
    if (!roster) return { accepted: false, reasonCode: 'UNKNOWN_SQUAD' };
    this.control.squads.push(createSquad(squadId, roster.role, position));
    return { accepted: true, reasonCode: 'OK', commandId, squadId, rallyId };
  }

  public setObjectiveOwner(objectiveId: ObjectiveId, owner: 'BLUE' | 'RED'): void {
    this.objectiveOwner.set(objectiveId, owner);
  }

  public kill(squadId: string): void {
    const squad = this.control.squads.find((candidate) => candidate.squadId === squadId);
    if (!squad) throw new Error(`Missing squad ${squadId}.`);
    squad.alive = false;
    squad.hp = 0;
    squad.order = 'DEAD';
    squad.path = [];
  }

  private apply(command: GameplayCommand): void {
    const squad = this.control.squads.find((candidate) => candidate.squadId === command.squadId);
    if (!squad) return;
    if (command.kind === 'MOVE') {
      squad.order = 'MOVING';
      squad.path = [{ ...command.target }];
      squad.target = null;
    } else if (command.kind === 'ATTACK') {
      squad.order = 'ATTACKING';
      squad.path = [];
      squad.target = { kind: 'SQUAD', squadId: command.targetSquadId };
    } else if (command.kind === 'HOLD') {
      squad.order = 'HOLDING';
      squad.path = [];
      squad.target = null;
    }
  }
}

function createSquad(squadId: string, role: typeof ROSTER[number]['role'], position: Point): SquadState {
  const definition = G1_ROLE_DEFINITIONS[role];
  return {
    squadId,
    memberIds: Array.from({ length: definition.maxMembers }, (_, index) => `${squadId}-member-${index + 1}`),
    faction: 'BLUE',
    role,
    alive: true,
    hp: definition.maxHp,
    maxHp: definition.maxHp,
    position: { ...position },
    order: 'IDLE',
    path: [],
    target: null,
    holdAnchor: null,
    rally: { ...position },
    cooldown: 0,
  };
}

function cloneCommand(command: GameplayCommand): GameplayCommand {
  return command.kind === 'MOVE' ? { ...command, target: { ...command.target } } : { ...command };
}
