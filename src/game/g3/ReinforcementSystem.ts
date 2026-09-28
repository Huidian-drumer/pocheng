import { G1_ROLE_DEFINITIONS } from '../g1/roleDefinitions';
import type { GameplayRole, SquadState, VillageControlState } from '../g1/types';
import { pointDistance } from '../g2/FrontierVillageMap';
import type { DefenderObjectiveModifiers } from '../g2/types';
import type { FrontierVillageSimulation } from '../g2/FrontierVillageSimulation';
import {
  G3_COMMAND_POINT_RULES,
  G3_REINFORCEMENT_RULES,
} from './G3DefenseConfig';
import type { G3DefenseFixture } from './G3DefenseFixture';
import type { DefenseTrace } from './DefenseTrace';
import type {
  DefenseAIObservationView,
  DefenseAIResourceView,
  DefenderSquadPlan,
  G3CommandResult,
  ReinforcementRolePool,
} from './types';

interface ReinforcementExecutionContext {
  commandId: string;
  role: GameplayRole;
  tick: number;
  simulation: FrontierVillageSimulation;
  observation: Readonly<DefenseAIObservationView>;
  modifiers: Readonly<DefenderObjectiveModifiers>;
}

/** Simulation-side reserve pool, cooldown and atomic spawn authority. */
export class ReinforcementSystem {
  private readonly pool: Record<GameplayRole, number> = { ...G3_REINFORCEMENT_RULES.initialPool };
  private readyAtTick = 0;
  private spawnSerial = 0;
  private readonly baseCooldownSeconds: number;

  public constructor(
    private readonly fixture: Readonly<G3DefenseFixture>,
    private readonly trace: DefenseTrace,
    private readonly registerPlan: (plan: DefenderSquadPlan) => void,
    baseCooldownSeconds: number = G3_REINFORCEMENT_RULES.baseCooldownSeconds,
  ) {
    if (!Number.isFinite(baseCooldownSeconds) || baseCooldownSeconds <= 0) {
      throw new RangeError('Base reinforcement cooldown must be finite and greater than zero.');
    }
    this.baseCooldownSeconds = baseCooldownSeconds;
  }

  public getResourceView(
    control: Readonly<VillageControlState>,
    modifiers: Readonly<DefenderObjectiveModifiers>,
    observation: Readonly<DefenseAIObservationView>,
  ): DefenseAIResourceView {
    return deepFreeze({
      faction: 'RED' as const,
      commandPoints: control.commandPoints.RED.current,
      commandPointMaximum: control.commandPoints.RED.max,
      commandPointRegenPerSecond: G3_COMMAND_POINT_RULES.baseRegenPerSecond * modifiers.cpRegenMultiplier,
      reinforcementPool: { ...this.pool } as ReinforcementRolePool,
      reinforcementCooldownRemainingSeconds: Math.max(0, this.readyAtTick - control.tick)
        * control.fixedStepSeconds,
      supplyAreaSafe: this.isSupplySafe(observation),
    });
  }

  public execute(context: ReinforcementExecutionContext): G3CommandResult {
    const { commandId, role, tick, simulation, observation, modifiers } = context;
    if (this.pool[role] <= 0) {
      return this.result(commandId, tick, false, 'ROLE_POOL_EMPTY', `${role} reserve pool is empty.`);
    }
    if (tick < this.readyAtTick) {
      return this.result(commandId, tick, false, 'REINFORCEMENT_COOLDOWN', 'Reinforcement cooldown is still active.');
    }
    if (!this.isSupplySafe(observation)) {
      return this.result(commandId, tick, false, 'SUPPLY_AREA_UNSAFE', 'A legally observed BLUE squad threatens the supply area.');
    }
    const snapshot = simulation.getControlSnapshot();
    const spawn = this.findSpawnPoint(snapshot, role);
    if (!spawn) {
      return this.result(commandId, tick, false, 'SUPPLY_SPAWN_BLOCKED', 'Every legal supply spawn slot is occupied.');
    }

    const cost = G3_REINFORCEMENT_RULES.baseCost + modifiers.reinforcementCpCostDelta;
    const squad = this.createReinforcement(role, spawn);
    const transaction = simulation.systemTrySpendAndSpawn('RED', cost, squad);
    if (transaction === 'NOT_ENOUGH_RESOURCE') {
      return this.result(commandId, tick, false, 'NOT_ENOUGH_RESOURCE', `Reinforcement requires ${cost} command points.`);
    }
    if (transaction === 'SPAWN_REJECTED') {
      return this.result(commandId, tick, false, 'SUPPLY_SPAWN_BLOCKED', 'Simulation rejected the validated supply spawn.');
    }

    this.pool[role] -= 1;
    const cooldownSeconds = this.baseCooldownSeconds
      * modifiers.reinforcementCooldownMultiplier;
    this.readyAtTick = tick + Math.round(cooldownSeconds / this.fixture.controlFixture.fixedStepSeconds);
    this.registerPlan({
      squadId: squad.squadId,
      role,
      postId: 'CENTRAL_RESERVE',
      homeObjectiveId: 'COMMAND',
      defenseAnchor: { ...this.fixture.reserveAnchor },
      centralReserve: true,
    });
    const result = this.result(
      commandId,
      tick,
      true,
      'OK',
      `${role} reinforcement entered through the supply area.`,
      [squad.squadId],
    );
    this.trace.record(tick, 'REINFORCEMENT_SPAWNED', result.debugMessage, {
      role,
      cost,
      cooldownSeconds,
      poolRemaining: this.pool[role],
      spawnX: spawn.x,
      spawnY: spawn.y,
    }, { squadId: squad.squadId, commandId });
    return result;
  }

  private isSupplySafe(observation: Readonly<DefenseAIObservationView>): boolean {
    return observation.visibleEnemies.every((enemy) => pointDistance(
      enemy.position,
      this.fixture.supplyArea.center,
    ) > G3_REINFORCEMENT_RULES.supplyUnsafeEnemyRadius);
  }

  private findSpawnPoint(control: Readonly<VillageControlState>, role: GameplayRole) {
    const radius = G1_ROLE_DEFINITIONS[role].radius;
    return this.fixture.reinforcementSpawnPoints.find((point) => control.squads.every((squad) => !squad.alive
      || pointDistance(point, squad.position) > radius + G1_ROLE_DEFINITIONS[squad.role].radius + 3));
  }

  private createReinforcement(role: GameplayRole, position: Readonly<{ x: number; y: number }>): SquadState {
    this.spawnSerial += 1;
    const definition = G1_ROLE_DEFINITIONS[role];
    const squadId = `red-${role}-reinforcement-${this.spawnSerial}`;
    return {
      squadId,
      memberIds: Array.from({ length: definition.maxMembers }, (_, index) => `${squadId}-member-${index + 1}`),
      faction: 'RED',
      role,
      alive: true,
      hp: definition.maxHp,
      maxHp: definition.maxHp,
      position: { ...position },
      order: 'IDLE',
      path: [],
      target: null,
      holdAnchor: null,
      rally: { ...this.fixture.reserveAnchor },
      cooldown: 0,
    };
  }

  private result(
    commandId: string,
    tick: number,
    accepted: boolean,
    reasonCode: G3CommandResult['reasonCode'],
    debugMessage: string,
    affectedEntityIds?: readonly string[],
  ): G3CommandResult {
    return deepFreeze({ accepted, commandId, reasonCode, debugMessage, appliedTick: tick, affectedEntityIds });
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
