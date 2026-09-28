import type { ActorBoundCommandPort } from '../g1/ControlSimulation';
import type { CommandResult, ControlFaction, GameplayCommand, GameplayRole, SquadState } from '../g1/types';
import { FrontierVillageSimulation } from '../g2/FrontierVillageSimulation';
import type {
  DefenderObjectiveModifiers,
  FrontierVillageSnapshot,
  MapGameplayDefinition,
  ObjectiveObservationView,
  RallyId,
} from '../g2/types';
import { validateRallyDeployment } from '../g2/FrontierVillageHalf';
import {
  G3_COMMAND_POINT_RULES,
  G3_DEFAULT_NORTH_WEST_CONFIG,
  type G3FormalHalfConfig,
  validateG3FormalRallyConfig,
} from './G3DefenseConfig';
import {
  createG3DefenseFixture,
  type G3AttackerDeploymentRallies,
  type G3DefenseFixture,
} from './G3DefenseFixture';
import { createDefenseAIObservation } from './DefenseObservation';
import { DefenseTrace } from './DefenseTrace';
import { ReinforcementSystem } from './ReinforcementSystem';
import { RuleBasedAIDefenseController } from './RuleBasedAIDefenseController';
import type {
  ActorBoundG3CommandPort,
  DefenseAIObservationView,
  DefenseAIResourceView,
  DefenderSquadPlan,
  G3CommandEnvelope,
  G3CommandResult,
  G3DebugView,
  G3TraceEvent,
  G3UnifiedGameplayCommand,
} from './types';

const FIXED_STEP_SECONDS = 0.05;
const MAX_QUEUED_REINFORCEMENTS = 64;
const MAX_RESULT_BUFFER = 1_024;

export interface G3DefenseRuntimeOptions {
  config?: G3FormalHalfConfig;
  mapDefinition?: Readonly<MapGameplayDefinition>;
  aiEnabled?: boolean;
  attackerDeploymentRallies?: G3AttackerDeploymentRallies;
  /** Optional G4 playability tuning. Defaults preserve the frozen G3 behavior. */
  combatDamageMultiplier?: number;
  secondaryLostModifiers?: Readonly<DefenderObjectiveModifiers>;
  baseReinforcementCooldownSeconds?: number;
  /** Opt-in deployment prototype support. Defaults to the established six-attacker RTS fixture. */
  deferAttackerDeployment?: boolean;
}

/** G3 composition root: G1 control + G2 capture + observation-only defense AI. */
export class G3DefenseRuntime {
  private readonly fixture: Readonly<G3DefenseFixture>;
  private readonly simulation: FrontierVillageSimulation;
  private readonly trace = new DefenseTrace();
  private readonly plans = new Map<string, DefenderSquadPlan>();
  private readonly reinforcement: ReinforcementSystem;
  private readonly ai: RuleBasedAIDefenseController;
  private readonly aiEnabled: boolean;
  private readonly queuedReinforcements: G3CommandEnvelope[] = [];
  private readonly issuedCommandIds = new Set<string>();
  private readonly results: G3CommandResult[] = [];
  private previousPositions = new Map<string, { x: number; y: number }>();
  private previousObjectives = new Map<string, string>();

  public constructor(options: G3DefenseRuntimeOptions = {}) {
    const config = validateG3FormalRallyConfig(options.config ?? G3_DEFAULT_NORTH_WEST_CONFIG);
    this.fixture = createG3DefenseFixture(config, options.attackerDeploymentRallies, {
      deferAttackerDeployment: options.deferAttackerDeployment,
      mapDefinition: options.mapDefinition,
    });
    for (const plan of this.fixture.defenderRoster) this.plans.set(plan.squadId, clonePlan(plan));
    this.simulation = new FrontierVillageSimulation(config, undefined, this.fixture, {
      combatDamageMultiplier: options.combatDamageMultiplier,
      secondaryLostModifiers: options.secondaryLostModifiers,
    });
    this.aiEnabled = options.aiEnabled ?? true;
    this.reinforcement = new ReinforcementSystem(
      this.fixture,
      this.trace,
      (plan) => this.plans.set(plan.squadId, clonePlan(plan)),
      options.baseReinforcementCooldownSeconds,
    );
    const aiPort = this.createCommandPort('ai-defense-v0');
    this.ai = new RuleBasedAIDefenseController(
      this.fixture.reserveAnchor,
      [config.primaryRally, config.secondaryRally],
      aiPort,
      this.trace,
      this.fixture.mapDefinition,
    );
    this.previousPositions = this.positionMap(this.simulation.getControlSnapshot().squads);
    this.previousObjectives = this.objectiveMap(this.simulation.getSnapshot());
  }

  public step(dt = FIXED_STEP_SECONDS): void {
    if (Math.abs(dt - FIXED_STEP_SECONDS) > Number.EPSILON) {
      throw new RangeError('G3DefenseRuntime requires a fixed 50ms step.');
    }
    if (this.simulation.getSnapshot().halfStatus !== 'ACTIVE') return;

    const beforeObservation = this.getDefenseAIObservation();
    const beforeResources = this.getReinforcementView(beforeObservation);
    if (this.aiEnabled) this.ai.beforeFixedStep(beforeObservation, beforeResources);
    const reinforcementResults = this.processQueuedReinforcements(beforeObservation);

    this.simulation.step(dt);
    const modifiers = this.simulation.getSnapshot().modifiers;
    this.simulation.systemRegenerateCommandPoints(
      'BLUE',
      G3_COMMAND_POINT_RULES.baseRegenPerSecond * dt,
    );
    this.simulation.systemRegenerateCommandPoints(
      'RED',
      G3_COMMAND_POINT_RULES.baseRegenPerSecond * modifiers.cpRegenMultiplier * dt,
    );

    const gameplayResults = this.simulation.drainCommandResults().map(toG3Result);
    const allResults = [...reinforcementResults, ...gameplayResults];
    for (const result of allResults) this.pushResult(result);
    this.ai.consumeCommandResults(allResults);
    this.recordMovementAndOutcomes();
  }

  public createCommandPort(actorId: string): ActorBoundG3CommandPort {
    const base = this.simulation.createCommandPort(actorId);
    return Object.freeze({
      actorId: base.actorId,
      faction: base.faction,
      getCurrentTick: (): number => this.simulation.getControlSnapshot().tick,
      issue: (
        commandId: string,
        command: G3UnifiedGameplayCommand,
        issuedTick = this.simulation.getControlSnapshot().tick,
      ): G3CommandResult | null => this.issue(base, commandId, command, issuedTick),
    });
  }

  public drainCommandResults(): G3CommandResult[] {
    return this.results.splice(0, this.results.length).map((result) => structuredClone(result));
  }

  public getSnapshot(): Readonly<FrontierVillageSnapshot> {
    return this.simulation.getSnapshot();
  }

  public getObservation(faction: ControlFaction): ObjectiveObservationView {
    return this.simulation.getObservation(faction);
  }

  public getDefenseAIObservation(): DefenseAIObservationView {
    return createDefenseAIObservation(this.simulation.getObservation('RED'), this.plans);
  }

  public getAIDebugView(): G3DebugView {
    const observation = this.getDefenseAIObservation();
    return this.ai.getDebugView(observation.tick, this.getReinforcementView(observation));
  }

  public getReinforcementView(
    observation = this.getDefenseAIObservation(),
  ): DefenseAIResourceView {
    const snapshot = this.simulation.getSnapshot();
    return this.reinforcement.getResourceView(snapshot.control, snapshot.modifiers, observation);
  }

  public getRuntimeTrace(): readonly G3TraceEvent[] {
    return this.trace.getAll();
  }

  public getFixture(): Readonly<G3DefenseFixture> {
    return this.fixture;
  }

  /**
   * System-only bridge for an already-authorized BLUE deployment. This never
   * appears on an actor command port and still delegates the mutation to the
   * fixed-step Simulation authority.
   */
  public systemSpawnAttackerSquad(rallyId: RallyId, squad: Readonly<SquadState>): boolean {
    const roster = this.fixture.attackerRoster.find((entry) => entry.squadId === squad.squadId);
    if (!roster || roster.role !== squad.role || squad.faction !== this.fixture.config.attackerFaction) return false;
    const deployment = validateRallyDeployment(this.fixture.config, {
      squadId: squad.squadId,
      faction: squad.faction,
      role: squad.role,
      rallyId,
      position: squad.position,
    }, this.fixture.mapDefinition);
    if (!deployment.accepted) return false;
    return this.simulation.systemSpawnSquad(structuredClone(squad));
  }

  private issue(
    base: ActorBoundCommandPort,
    commandId: string,
    command: G3UnifiedGameplayCommand,
    issuedTick: number,
  ): G3CommandResult | null {
    if (this.issuedCommandIds.has(commandId)) {
      const duplicate = this.result(commandId, false, 'DUPLICATE_COMMAND', 'Command id has already been issued.');
      this.pushResult(duplicate);
      return duplicate;
    }
    this.issuedCommandIds.add(commandId);
    if (command.kind !== 'REQUEST_REINFORCEMENT') {
      const immediate = base.issue(commandId, cloneGameplayCommand(command), issuedTick);
      if (immediate) {
        const converted = toG3Result(immediate);
        this.pushResult(converted);
        return converted;
      }
      return null;
    }

    if (base.faction !== 'RED') {
      const rejected = this.result(commandId, false, 'WRONG_FACTION', 'Only the RED defender may request reinforcements.');
      this.pushResult(rejected);
      return rejected;
    }
    if (this.queuedReinforcements.length >= MAX_QUEUED_REINFORCEMENTS) {
      const rejected = this.result(commandId, false, 'COMMAND_NOT_ALLOWED', 'Reinforcement command queue is full.');
      this.pushResult(rejected);
      return rejected;
    }
    this.queuedReinforcements.push({
      commandId,
      actorId: base.actorId,
      faction: 'RED',
      issuedTick,
      command: { ...command },
    });
    return null;
  }

  private processQueuedReinforcements(
    observation: Readonly<DefenseAIObservationView>,
  ): G3CommandResult[] {
    const results: G3CommandResult[] = [];
    const modifiers = this.simulation.getSnapshot().modifiers;
    while (this.queuedReinforcements.length > 0) {
      const envelope = this.queuedReinforcements.shift();
      if (!envelope || envelope.command.kind !== 'REQUEST_REINFORCEMENT') continue;
      results.push(this.reinforcement.execute({
        commandId: envelope.commandId,
        role: envelope.command.role,
        tick: this.simulation.getControlSnapshot().tick,
        simulation: this.simulation,
        observation,
        modifiers,
      }));
    }
    return results;
  }

  private recordMovementAndOutcomes(): void {
    const snapshot = this.simulation.getSnapshot();
    if (snapshot.tick % 10 === 0) {
      for (const squad of snapshot.control.squads) {
        const previous = this.previousPositions.get(squad.squadId);
        if (previous && Math.hypot(squad.position.x - previous.x, squad.position.y - previous.y) >= 1) {
          this.trace.record(snapshot.tick, 'SQUAD_MOVED', `${squad.squadId} moved through fixed-step Simulation.`, {
            fromX: previous.x,
            fromY: previous.y,
            toX: squad.position.x,
            toY: squad.position.y,
            order: squad.order,
          }, { squadId: squad.squadId });
        }
      }
      this.previousPositions = this.positionMap(snapshot.control.squads);
    }
    for (const objective of snapshot.objectives) {
      const signature = `${objective.owner}:${objective.status}:${objective.captureProgress.toFixed(3)}`;
      const previous = this.previousObjectives.get(objective.id);
      if (previous && previous !== signature
        && (objective.owner === 'BLUE' || objective.status === 'CAPTURING' || objective.contested)) {
        this.trace.record(snapshot.tick, 'OBJECTIVE_OUTCOME', `${objective.id} changed to ${objective.status}.`, {
          owner: objective.owner,
          status: objective.status,
          captureProgress: objective.captureProgress,
          contested: objective.contested,
        }, { objectiveId: objective.id });
      }
      this.previousObjectives.set(objective.id, signature);
    }
  }

  private positionMap(squads: readonly Readonly<SquadState>[]) {
    return new Map(squads.map((squad) => [squad.squadId, { ...squad.position }]));
  }

  private objectiveMap(snapshot: Readonly<FrontierVillageSnapshot>) {
    return new Map(snapshot.objectives.map((objective) => [
      objective.id,
      `${objective.owner}:${objective.status}:${objective.captureProgress.toFixed(3)}`,
    ]));
  }

  private result(
    commandId: string,
    accepted: boolean,
    reasonCode: G3CommandResult['reasonCode'],
    debugMessage: string,
  ): G3CommandResult {
    return {
      accepted,
      commandId,
      reasonCode,
      debugMessage,
      appliedTick: this.simulation.getControlSnapshot().tick,
    };
  }

  private pushResult(result: G3CommandResult): void {
    if (this.results.length >= MAX_RESULT_BUFFER) this.results.shift();
    this.results.push(structuredClone(result));
  }
}

export function createG3RuntimeForRallies(
  primaryRally: RallyId,
  secondaryRally: RallyId,
  aiEnabled = true,
): G3DefenseRuntime {
  return new G3DefenseRuntime({
    config: {
      attackerFaction: 'BLUE',
      defenderFaction: 'RED',
      primaryRally,
      secondaryRally,
    },
    aiEnabled,
  });
}

function cloneGameplayCommand(command: GameplayCommand): GameplayCommand {
  return command.kind === 'MOVE' ? { ...command, target: { ...command.target } } : { ...command };
}

function clonePlan(plan: Readonly<DefenderSquadPlan>): DefenderSquadPlan {
  return { ...plan, defenseAnchor: { ...plan.defenseAnchor } };
}

function toG3Result(result: Readonly<CommandResult>): G3CommandResult {
  return {
    ...result,
    affectedEntityIds: result.affectedEntityIds ? [...result.affectedEntityIds] : undefined,
  };
}

export function createReinforcementCommand(role: GameplayRole): G3UnifiedGameplayCommand {
  return { kind: 'REQUEST_REINFORCEMENT', role };
}
