import type { GameplayRole, Point } from '../../game/g1/types';
import { FRONTIER_VILLAGE_MAP } from '../../game/g2/FrontierVillageMap';
import { validateMapGameplayDefinition } from '../../game/g2/MapGameplayDefinition';
import type { MapGameplayDefinition, ObjectiveId, RallyId } from '../../game/g2/types';
import type { G3FormalHalfConfig } from '../../game/g3/G3DefenseConfig';
import {
  DEPLOYMENT_BATTLE_FIXED_STEP_SECONDS,
  DeploymentBattleSession,
  type DeploymentBattleSessionOptions,
} from '../../game/g4/DeploymentBattleSession';
import type {
  DeploymentBattleActionResult,
  DeploymentBattleDeployResult,
  DeploymentBattleRallyResult,
} from '../../game/g4/DeploymentBattleController';
import type { G4TimingProfileId } from '../../game/g4/types';
import type {
  GameplayPresentationEventBatch,
  GameplayPresentationSnapshot,
} from './GameplayPresentationContract';
import {
  G45PresentationEventBuffer,
  type G45PresentationFrameState,
} from './G45PresentationEventBuffer';
import { G45PresentationMapper } from './G45PresentationMapper';

let nextMatchSequence = 0;

export interface G45GameplayPresentationBridgeOptions {
  readonly config?: Readonly<G3FormalHalfConfig>;
  readonly timingProfile?: G4TimingProfileId;
  readonly aiEnabled?: boolean;
  readonly mapDefinition?: Readonly<MapGameplayDefinition>;
  readonly eventCapacity?: number;
}

/**
 * Realtime, engine-neutral facade. Commands enter the established controller;
 * snapshots/events leave through immutable presentation DTOs.
 */
export class G45GameplayPresentationBridge {
  private sessionOptions: Readonly<DeploymentBattleSessionOptions>;
  private readonly mapper: G45PresentationMapper;
  private readonly eventBuffer: G45PresentationEventBuffer;
  private session: DeploymentBattleSession;
  private matchId: string;
  private snapshotSequence = 0;
  private presentationSnapshot: Readonly<GameplayPresentationSnapshot>;

  public constructor(options: Readonly<G45GameplayPresentationBridgeOptions> = {}) {
    const mapDefinition = validateMapGameplayDefinition(options.mapDefinition ?? FRONTIER_VILLAGE_MAP);
    this.sessionOptions = Object.freeze({
      ...(options.config ? { config: Object.freeze({ ...options.config }) } : {}),
      ...(options.timingProfile ? { timingProfile: options.timingProfile } : {}),
      ...(options.aiEnabled !== undefined ? { aiEnabled: options.aiEnabled } : {}),
      mapDefinition,
    });
    this.mapper = new G45PresentationMapper(mapDefinition);
    this.eventBuffer = new G45PresentationEventBuffer(options.eventCapacity);
    this.session = new DeploymentBattleSession(this.sessionOptions);
    this.matchId = createMatchId();
    const frame = this.readFrame();
    this.eventBuffer.initialize(this.matchId, frame);
    this.presentationSnapshot = this.mapFrame(frame);
  }

  public start(): boolean {
    const before = this.readFrame();
    const accepted = this.session.startEarly();
    const after = this.readFrame();
    this.eventBuffer.observeTransition(before, after);
    this.presentationSnapshot = this.mapFrame(after);
    return accepted;
  }

  public restart(config?: Readonly<G3FormalHalfConfig>): Readonly<GameplayPresentationSnapshot> {
    if (config) {
      this.sessionOptions = Object.freeze({
        ...this.sessionOptions,
        config: Object.freeze({ ...config }),
      });
      this.session = new DeploymentBattleSession(this.sessionOptions);
    } else {
      this.session.restart();
    }
    this.matchId = createMatchId();
    this.snapshotSequence = 0;
    this.mapper.reset();
    const frame = this.readFrame();
    this.eventBuffer.reset(this.matchId, frame);
    this.presentationSnapshot = this.mapFrame(frame);
    return this.presentationSnapshot;
  }

  public step(): Readonly<GameplayPresentationSnapshot> {
    const before = this.readFrame();
    this.session.step(DEPLOYMENT_BATTLE_FIXED_STEP_SECONDS);
    const after = this.readFrame();
    this.eventBuffer.observeTransition(before, after);
    this.presentationSnapshot = this.mapFrame(after);
    return this.presentationSnapshot;
  }

  public selectDeploymentRole(role: GameplayRole): Readonly<DeploymentBattleActionResult> {
    const result = this.session.selectDeploymentRole(role);
    const frame = this.readFrame();
    if (result.accepted
      && frame.interaction.mode === 'DEPLOY'
      && frame.interaction.selectedRole === role) {
      this.eventBuffer.recordDeploymentSelected(frame, role);
    }
    this.presentationSnapshot = this.mapFrame(frame);
    return result;
  }

  public deploySelectedAt(
    rallyId: RallyId,
    position: Readonly<Point>,
    commandId?: string,
  ): Readonly<DeploymentBattleDeployResult> {
    const before = this.readFrame();
    const result = this.session.deploySelectedAt(rallyId, position, commandId);
    const after = this.readFrame();
    this.eventBuffer.observeTransition(before, after);
    if (result.accepted && result.squadId) {
      this.eventBuffer.recordPlayerDeployed(
        after,
        result.squadId,
        rallyId,
        result.targetObjectiveId,
      );
    }
    this.presentationSnapshot = this.mapFrame(after);
    return result;
  }

  public beginRallySelection(): Readonly<DeploymentBattleActionResult> {
    const result = this.session.beginRallySelection();
    this.presentationSnapshot = this.mapFrame(this.readFrame());
    return result;
  }

  public chooseRallyTarget(objectiveId: ObjectiveId): Readonly<DeploymentBattleRallyResult> {
    const before = this.readFrame();
    this.eventBuffer.recordRallyRequested(objectiveId);
    const result = this.session.chooseRallyTarget(objectiveId);
    const after = this.readFrame();
    this.eventBuffer.observeTransition(before, after);
    if (!result.accepted && result.pendingSquadCount === 0) this.eventBuffer.cancelRallyRequest();
    this.presentationSnapshot = this.mapFrame(after);
    return result;
  }

  public cancelInteraction(): Readonly<DeploymentBattleActionResult> {
    const result = this.session.cancelInteraction();
    if (result.accepted) this.eventBuffer.cancelRallyRequest();
    this.presentationSnapshot = this.mapFrame(this.readFrame());
    return result;
  }

  public getSnapshot(): Readonly<GameplayPresentationSnapshot> {
    return this.presentationSnapshot;
  }

  public getEvents(afterSequence = 0): Readonly<GameplayPresentationEventBatch> {
    return this.eventBuffer.getSince(afterSequence);
  }

  private readFrame(): Readonly<G45PresentationFrameState> {
    return {
      gameplay: this.session.getSnapshot(),
      observation: this.session.getObservation(),
      interaction: this.session.getInteractionState(),
    };
  }

  private mapFrame(frame: Readonly<G45PresentationFrameState>): Readonly<GameplayPresentationSnapshot> {
    this.snapshotSequence += 1;
    return this.mapper.map({
      matchId: this.matchId,
      snapshotSequence: this.snapshotSequence,
      gameplay: frame.gameplay,
      observation: frame.observation,
      interaction: frame.interaction,
    });
  }
}

function createMatchId(): string {
  nextMatchSequence += 1;
  return `g45-match-${Date.now().toString(36)}-${nextMatchSequence.toString(36)}`;
}
