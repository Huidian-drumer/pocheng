import { ControlSimulation, type ActorBoundCommandPort } from '../g1/ControlSimulation';
import type { CommandResult, ControlFaction, GameplayCommand, SquadState, VillageControlState } from '../g1/types';
import { createFrontierVillageHalf, type FrontierVillageFixtureSetup, type FrontierVillageHalfDefinition } from './FrontierVillageHalf';
import { ObjectiveCaptureSystem } from './ObjectiveCaptureSystem';
import { createObjectiveObservation } from './ObjectiveObservation';
import type {
  DefenderObjectiveModifiers,
  FrontierVillageHalfConfig,
  FrontierVillageSnapshot,
  ObjectiveObservationView,
} from './types';

export interface FrontierVillageSimulationOptions {
  combatDamageMultiplier?: number;
  secondaryLostModifiers?: Readonly<DefenderObjectiveModifiers>;
}

export class FrontierVillageSimulation {
  private readonly half: FrontierVillageHalfDefinition;
  private readonly control: ControlSimulation;
  private readonly capture: ObjectiveCaptureSystem;
  private controlSnapshot: Readonly<VillageControlState>;

  public constructor(
    config: FrontierVillageHalfConfig,
    setup?: FrontierVillageFixtureSetup,
    halfDefinition?: FrontierVillageHalfDefinition,
    options: Readonly<FrontierVillageSimulationOptions> = {},
  ) {
    this.half = halfDefinition ?? createFrontierVillageHalf(config, setup);
    this.control = new ControlSimulation(this.half.controlFixture, {
      combatDamageMultiplier: options.combatDamageMultiplier,
    });
    this.capture = new ObjectiveCaptureSystem(
      this.half.config,
      options.secondaryLostModifiers,
      this.half.mapDefinition,
    );
    this.controlSnapshot = this.control.getSnapshot();
  }

  public step(dt = this.half.controlFixture.fixedStepSeconds): void {
    if (this.capture.getHalfStatus() !== 'ACTIVE') return;
    this.control.step(dt);
    this.controlSnapshot = this.control.getSnapshot();
    this.capture.step(this.controlSnapshot, dt);
  }

  public createCommandPort(actorId: string): ActorBoundCommandPort {
    const port = this.control.createCommandPort(actorId);
    return Object.freeze({
      actorId: port.actorId,
      faction: port.faction,
      getCurrentTick: (): number => this.controlSnapshot.tick,
      issue: (commandId: string, command: GameplayCommand, issuedTick?: number): CommandResult | null => {
        if (this.capture.getHalfStatus() !== 'ACTIVE') {
          return {
            accepted: false,
            commandId,
            reasonCode: 'COMMAND_NOT_ALLOWED',
            debugMessage: 'The half has ended with CORE_SUCCESS.',
            appliedTick: this.controlSnapshot.tick,
          };
        }
        return port.issue(commandId, command, issuedTick);
      },
    });
  }

  public drainCommandResults(): CommandResult[] {
    return this.control.drainCommandResults();
  }

  public getControlSnapshot(): Readonly<VillageControlState> {
    return this.controlSnapshot;
  }

  /** Later-Gate Simulation authority. Never expose these methods through an actor command port. */
  public systemRegenerateCommandPoints(faction: ControlFaction, amount: number): void {
    this.control.systemRegenerateCommandPoints(faction, amount);
    this.controlSnapshot = this.control.getSnapshot();
  }

  /** Later-Gate Simulation authority. Failed spends are atomic. */
  public systemTrySpendCommandPoints(faction: ControlFaction, amount: number): boolean {
    const spent = this.control.systemTrySpendCommandPoints(faction, amount);
    if (spent) this.controlSnapshot = this.control.getSnapshot();
    return spent;
  }

  /** Later-Gate Simulation authority for already-validated runtime reinforcements. */
  public systemSpawnSquad(squad: SquadState): boolean {
    const spawned = this.control.systemSpawnSquad(squad);
    if (spawned) this.controlSnapshot = this.control.getSnapshot();
    return spawned;
  }

  /** Later-Gate Simulation authority for an atomic command-point spend + spawn. */
  public systemTrySpendAndSpawn(
    faction: ControlFaction,
    amount: number,
    squad: SquadState,
  ): 'OK' | 'NOT_ENOUGH_RESOURCE' | 'SPAWN_REJECTED' {
    const outcome = this.control.systemTrySpendAndSpawn(faction, amount, squad);
    if (outcome === 'OK') this.controlSnapshot = this.control.getSnapshot();
    return outcome;
  }

  public getSnapshot(): Readonly<FrontierVillageSnapshot> {
    return deepFreeze({
      mapId: this.half.mapDefinition.mapId,
      layoutId: this.half.mapDefinition.layoutId,
      tick: this.controlSnapshot.tick,
      fixedStepSeconds: this.controlSnapshot.fixedStepSeconds,
      halfStatus: this.capture.getHalfStatus(),
      config: { ...this.half.config },
      pairPolicy: this.half.pairPolicy,
      rallies: this.half.rallies.map((rally) => ({ ...rally })),
      objectives: this.capture.getStates().map((state) => ({ ...state })),
      modifiers: { ...this.capture.getModifiers() },
      control: structuredClone(this.controlSnapshot),
    });
  }

  public getObservation(faction: ControlFaction): ObjectiveObservationView {
    return createObjectiveObservation(this.getSnapshot(), faction, this.half.mapDefinition);
  }

  public getHalfDefinition(): FrontierVillageHalfDefinition {
    return this.half;
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}

