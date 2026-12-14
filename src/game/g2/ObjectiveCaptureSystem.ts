import type { VillageControlState } from '../g1/types';
import { G1_ACTIVE_ROLES } from '../g1/roleDefinitions';
import { FRONTIER_VILLAGE_MAP, OBJECTIVE_IDS } from './FrontierVillageMap';
import type {
  ControlFaction,
} from '../g1/types';
import type {
  DefenderObjectiveModifiers,
  FrontierVillageHalfConfig,
  HalfStatus,
  MapGameplayDefinition,
  ObjectiveId,
  ObjectiveState,
} from './types';

const COMPLETION_EPSILON = 1e-9;

export const LEGACY_DEFENDER_OBJECTIVE_LOST_MODIFIERS: Readonly<DefenderObjectiveModifiers> = Object.freeze({
  reinforcementCpCostDelta: 1,
  cpRegenMultiplier: 0.8,
  reinforcementCooldownMultiplier: 1.5,
});

/** Simulation-owned, renderer-independent G2 capture authority. */
export class ObjectiveCaptureSystem {
  private readonly states: ObjectiveState[];
  private readonly lostModifiers: Readonly<DefenderObjectiveModifiers>;
  private halfStatus: HalfStatus = 'ACTIVE';

  public constructor(
    private readonly config: Readonly<FrontierVillageHalfConfig>,
    lostModifiers: Readonly<DefenderObjectiveModifiers> = LEGACY_DEFENDER_OBJECTIVE_LOST_MODIFIERS,
    private readonly mapDefinition: Readonly<MapGameplayDefinition> = FRONTIER_VILLAGE_MAP,
  ) {
    validateLostModifiers(lostModifiers);
    this.lostModifiers = Object.freeze({ ...lostModifiers });
    this.states = OBJECTIVE_IDS.map((id) => {
      const definition = this.mapDefinition.objectives[id];
      return {
        id,
        kind: definition.kind,
        owner: config.defenderFaction,
        capturingFaction: null,
        progressSeconds: 0,
        captureSeconds: definition.captureSeconds,
        captureProgress: 0,
        contested: false,
        status: 'DEFENDER_CONTROLLED',
      };
    });
  }

  public step(control: Readonly<VillageControlState>, dt: number): void {
    if (this.halfStatus !== 'ACTIVE') return;
    if (Math.abs(dt - control.fixedStepSeconds) > Number.EPSILON) {
      throw new RangeError(`ObjectiveCaptureSystem requires the shared fixed ${control.fixedStepSeconds * 1000}ms step.`);
    }
    for (const state of this.states) this.updateObjective(state, control, dt);
  }

  public getStates(): readonly ObjectiveState[] {
    return deepFreeze(structuredClone(this.states));
  }

  public getHalfStatus(): HalfStatus {
    return this.halfStatus;
  }

  public getModifiers(): Readonly<DefenderObjectiveModifiers> {
    const owner = (id: ObjectiveId): ControlFaction => this.states.find((state) => state.id === id)!.owner;
    return Object.freeze({
      reinforcementCpCostDelta: owner('BARRACKS') === this.config.defenderFaction
        ? 0
        : this.lostModifiers.reinforcementCpCostDelta,
      cpRegenMultiplier: owner('WORKSHOP') === this.config.defenderFaction
        ? 1
        : this.lostModifiers.cpRegenMultiplier,
      reinforcementCooldownMultiplier: owner('GRANARY') === this.config.defenderFaction
        ? 1
        : this.lostModifiers.reinforcementCooldownMultiplier,
    });
  }

  private updateObjective(
    state: ObjectiveState,
    control: Readonly<VillageControlState>,
    dt: number,
  ): void {
    const definition = this.mapDefinition.objectives[state.id];
    const present = new Set<ControlFaction>();
    for (const squad of control.squads) {
      if (!squad.alive || squad.order === 'DEAD' || squad.order === 'RETREATING') continue;
      if (!G1_ACTIVE_ROLES.includes(squad.role)) continue;
      if (Math.hypot(
        squad.position.x - definition.position.x,
        squad.position.y - definition.position.y,
      ) <= definition.radius) present.add(squad.faction);
    }

    const ownerPresent = present.has(state.owner);
    const challenger = ([this.config.attackerFaction, this.config.defenderFaction] as const)
      .find((faction) => faction !== state.owner && present.has(faction)) ?? null;

    if (ownerPresent && challenger) {
      state.contested = true;
      state.status = 'CONTESTED';
      this.syncProgress(state);
      return;
    }

    state.contested = false;
    if (challenger) {
      if (state.capturingFaction !== challenger) {
        state.capturingFaction = challenger;
        state.progressSeconds = 0;
      }
      state.progressSeconds = Math.min(state.captureSeconds, state.progressSeconds + dt);
      state.status = 'CAPTURING';
      this.syncProgress(state);
      if (state.progressSeconds + COMPLETION_EPSILON >= state.captureSeconds) {
        this.completeCapture(state, challenger);
      }
      return;
    }

    if (state.progressSeconds > 0) {
      const recoveryMultiplier = ownerPresent ? 1 : 0.5;
      state.progressSeconds = Math.max(0, state.progressSeconds - dt * recoveryMultiplier);
      if (state.progressSeconds <= COMPLETION_EPSILON) {
        state.progressSeconds = 0;
        state.capturingFaction = null;
      }
    }
    state.status = this.controlledStatus(state.owner);
    this.syncProgress(state);
  }

  private completeCapture(state: ObjectiveState, capturingFaction: ControlFaction): void {
    state.owner = capturingFaction;
    state.progressSeconds = 0;
    state.captureProgress = 0;
    state.capturingFaction = null;
    state.contested = false;
    state.status = this.controlledStatus(capturingFaction);
    if (state.id === 'COMMAND' && capturingFaction === this.config.attackerFaction) {
      this.halfStatus = 'CORE_SUCCESS';
    }
  }

  private controlledStatus(owner: ControlFaction): ObjectiveState['status'] {
    return owner === this.config.defenderFaction ? 'DEFENDER_CONTROLLED' : 'ATTACKER_CONTROLLED';
  }

  private syncProgress(state: ObjectiveState): void {
    state.captureProgress = Math.max(0, Math.min(1, state.progressSeconds / state.captureSeconds));
  }
}

function validateLostModifiers(modifiers: Readonly<DefenderObjectiveModifiers>): void {
  if (!Number.isFinite(modifiers.reinforcementCpCostDelta) || modifiers.reinforcementCpCostDelta < 0) {
    throw new RangeError('Barracks reinforcement CP cost delta must be finite and non-negative.');
  }
  if (!Number.isFinite(modifiers.cpRegenMultiplier) || modifiers.cpRegenMultiplier <= 0) {
    throw new RangeError('Workshop CP regeneration multiplier must be finite and greater than zero.');
  }
  if (!Number.isFinite(modifiers.reinforcementCooldownMultiplier)
    || modifiers.reinforcementCooldownMultiplier <= 0) {
    throw new RangeError('Granary reinforcement cooldown multiplier must be finite and greater than zero.');
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}

