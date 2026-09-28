import type { GameplayRole, Point } from '../g1/types';
import { FRONTIER_VILLAGE_MAP } from '../g2/FrontierVillageMap';
import { validateMapGameplayDefinition } from '../g2/MapGameplayDefinition';
import type { MapGameplayDefinition, ObjectiveId, ObjectiveObservationView, RallyId } from '../g2/types';
import {
  G3_ATTACKER_ROSTER,
} from '../g3/G3DefenseFixture';
import {
  G3_DEFAULT_NORTH_WEST_CONFIG,
  type G3FormalHalfConfig,
} from '../g3/G3DefenseConfig';
import {
  DeploymentBattleController,
  type DeploymentBattleActionResult,
  type DeploymentBattleDeployResult,
  type DeploymentBattleRallyResult,
  type DeploymentBattleState,
} from './DeploymentBattleController';
import { G4HalfRuntime } from './G4HalfRuntime';
import type { G4HalfSnapshot, G4TimingProfileId } from './types';

export const DEPLOYMENT_BATTLE_FIXED_STEP_SECONDS = 0.05;

export interface DeploymentBattleSessionOptions {
  config?: Readonly<G3FormalHalfConfig>;
  timingProfile?: G4TimingProfileId;
  aiEnabled?: boolean;
  mapDefinition?: Readonly<MapGameplayDefinition>;
}

interface NormalizedDeploymentBattleSessionOptions {
  config: Readonly<G3FormalHalfConfig>;
  timingProfile: G4TimingProfileId;
  aiEnabled: boolean;
  mapDefinition: Readonly<MapGameplayDefinition>;
}

/**
 * Engine-neutral composition root for the validated deployment battle.
 *
 * The session is intentionally thin: G4/G3/G2/G1 remain the sole gameplay
 * authorities. Browser and engine integrations call these input methods and
 * consume immutable snapshots; they never receive a mutable Simulation object.
 */
export class DeploymentBattleSession {
  private readonly options: Readonly<NormalizedDeploymentBattleSessionOptions>;
  private runtime: G4HalfRuntime;
  private controller: DeploymentBattleController;

  public constructor(options: Readonly<DeploymentBattleSessionOptions> = {}) {
    this.options = Object.freeze({
      config: Object.freeze({ ...(options.config ?? G3_DEFAULT_NORTH_WEST_CONFIG) }),
      timingProfile: options.timingProfile ?? 'PLAYABILITY_TIMING_CANDIDATE_A',
      aiEnabled: options.aiEnabled ?? true,
      mapDefinition: validateMapGameplayDefinition(options.mapDefinition ?? FRONTIER_VILLAGE_MAP),
    });
    const match = this.createMatch();
    this.runtime = match.runtime;
    this.controller = match.controller;
  }

  public restart(): void {
    const match = this.createMatch();
    this.runtime = match.runtime;
    this.controller = match.controller;
  }

  public startEarly(): boolean {
    return this.runtime.startEarly();
  }

  public step(dt = DEPLOYMENT_BATTLE_FIXED_STEP_SECONDS): void {
    if (Math.abs(dt - DEPLOYMENT_BATTLE_FIXED_STEP_SECONDS) > Number.EPSILON) {
      throw new RangeError('DeploymentBattleSession requires a fixed 50ms step.');
    }
    this.runtime.step(dt);
    if (this.runtime.getPhase() !== 'PREPARATION') this.controller.update();
  }

  public selectDeploymentRole(role: GameplayRole): Readonly<DeploymentBattleActionResult> {
    return this.controller.selectDeploymentRole(role);
  }

  public deploySelectedAt(
    rallyId: RallyId,
    position: Readonly<Point>,
    commandId?: string,
  ): Readonly<DeploymentBattleDeployResult> {
    return this.controller.deploySelectedAt(rallyId, position, commandId);
  }

  public beginRallySelection(): Readonly<DeploymentBattleActionResult> {
    return this.controller.beginRallySelection();
  }

  public chooseRallyTarget(objectiveId: ObjectiveId): Readonly<DeploymentBattleRallyResult> {
    return this.controller.chooseRallyTarget(objectiveId);
  }

  public cancelInteraction(): Readonly<DeploymentBattleActionResult> {
    return this.controller.cancelInteraction();
  }

  public previewObjectiveForRally(rallyId: RallyId): ObjectiveId {
    return this.controller.previewObjectiveForRally(rallyId);
  }

  public getSnapshot(): Readonly<G4HalfSnapshot> {
    return this.runtime.getSnapshot();
  }

  public getObservation(): Readonly<ObjectiveObservationView> {
    return this.runtime.getPlayerObservation();
  }

  public getInteractionState(): Readonly<DeploymentBattleState> {
    return this.controller.getState();
  }

  private createMatch(): { runtime: G4HalfRuntime; controller: DeploymentBattleController } {
    const runtime = new G4HalfRuntime({
      config: { ...this.options.config },
      mapDefinition: this.options.mapDefinition,
      timingProfile: this.options.timingProfile,
      deploymentMode: 'DEFERRED_POOL',
      aiEnabled: this.options.aiEnabled,
    });
    const controller = new DeploymentBattleController({
      runtime,
      navigationMap: this.options.mapDefinition.groundNavigation,
      roster: G3_ATTACKER_ROSTER.map(({ squadId, role }) => ({ squadId, role })),
      activeRallies: [this.options.config.primaryRally, this.options.config.secondaryRally],
      initialObjectiveByRally: Object.fromEntries(
        Object.entries(this.options.mapDefinition.rallies)
          .map(([rallyId, rally]) => [rallyId, rally.initialObjectiveId]),
      ) as Record<RallyId, ObjectiveId>,
    });
    return { runtime, controller };
  }
}
