import type { CommandResult, GameplayCommand, GameplayRole, Point } from '../g1/types';
import type {
  DefenderObjectiveModifiers,
  FrontierVillageSnapshot,
  ObjectiveId,
  RallyId,
} from '../g2/types';
import type { G3TraceEvent } from '../g3/types';

export type G4TimingProfileId =
  | 'PLAYABILITY_TIMING_CANDIDATE_A'
  | 'LEGACY_REFERENCE'
  | 'DEV_FAST_MATCH'
  /** Compatibility only for historical G4 tests and traces. */
  | 'RELEASE';
export type G4HalfPhase = 'PREPARATION' | 'COMBAT' | 'RESULT';
export type G4HalfEndReason = 'CORE_SUCCESS' | 'TIMEOUT';
export type G4DeploymentMode = 'RTS_PREASSIGNED' | 'DEFERRED_POOL';
export type G4PlaythroughRoute =
  | 'DIRECT_COMMAND_RUSH'
  | 'BARRACKS_FIRST'
  | 'WORKSHOP_FIRST'
  | 'GRANARY_FIRST'
  | 'FEINT_SWITCH';

export interface G4TimingProfile {
  id: G4TimingProfileId;
  tuningStatus: 'PRODUCT_TEST_CANDIDATE' | 'LEGACY_REFERENCE' | 'DEV_FAST_VALIDATION';
  preparationSeconds: number;
  combatSeconds: number;
  releaseRecordEligible: boolean;
  /** One global value is applied to both factions; asymmetric damage is not representable here. */
  combatDamageMultiplier: number;
  baseReinforcementCooldownSeconds: number;
  secondaryModifiers: Readonly<DefenderObjectiveModifiers>;
}

/** Test-only override used to compare candidate multipliers without mutating frozen profiles. */
export interface G4PlayabilityTuningOverride {
  combatDamageMultiplier?: number;
  baseReinforcementCooldownSeconds?: number;
  secondaryModifiers?: Partial<DefenderObjectiveModifiers>;
}

export type G4SecondaryObjectiveId = 'BARRACKS' | 'WORKSHOP' | 'GRANARY';

/**
 * Runtime-observed effect evidence. Values are deterministic fixed-step telemetry,
 * not a balance conclusion.
 */
export interface G4SecondaryEffectTelemetry {
  objectiveId: G4SecondaryObjectiveId;
  activatedAt: number | null;
  remainingCombatTimeAtActivation: number | null;
  currentlyActive: boolean;
  activationCount: number;
  activeSeconds: number;
  reinforcementSpawnsAfterActivation: number;
  /** BARRACKS: sum of actual reinforcement cost above the unchanged base cost. */
  additionalCpSpent: number;
  /** BARRACKS: AI requests rejected specifically while it had base cost but not tuned cost. */
  cpBlockedAttemptCount: number;
  /** BARRACKS: measured wait from first tuned-cost rejection until spawn or half end. */
  reinforcementWaitSeconds: number;
  /** WORKSHOP: actual regen not received, accounting for CP cap and reinforcement spends. */
  cpRegenDenied: number;
  /** GRANARY: observed spawn-to-spawn intervals whose endpoints are both after activation. */
  observedReinforcementIntervals: readonly number[];
  /** GRANARY: extra cooldown seconds actually scheduled by post-activation spawns. */
  additionalCooldownScheduled: number;
}

export type G4SecondaryEffectTelemetryByObjective = Readonly<
  Record<G4SecondaryObjectiveId, Readonly<G4SecondaryEffectTelemetry>>
>;

export interface G4DeploymentState {
  squadId: string;
  role: GameplayRole;
  rallyId: RallyId | null;
}

export type G4DeploymentReasonCode =
  | 'OK'
  | 'MODE_NOT_ALLOWED'
  | 'NOT_PREPARATION'
  | 'UNKNOWN_SQUAD'
  | 'INACTIVE_RALLY';

export interface G4DeploymentResult {
  accepted: boolean;
  reasonCode: G4DeploymentReasonCode;
  squadId: string;
  rallyId: RallyId;
}

export type G4CombatDeploymentReasonCode =
  | 'OK'
  | 'MODE_NOT_ALLOWED'
  | 'NOT_COMBAT'
  | 'INVALID_COMMAND_ID'
  | 'DUPLICATE_COMMAND'
  | 'UNKNOWN_SQUAD'
  | 'SQUAD_UNAVAILABLE'
  | 'INACTIVE_RALLY'
  | 'OUTSIDE_DEPLOYMENT_ZONE'
  | 'INVALID_POSITION'
  | 'POSITION_BLOCKED'
  | 'SPAWN_REJECTED';

export interface G4CombatDeploymentResult {
  accepted: boolean;
  reasonCode: G4CombatDeploymentReasonCode;
  commandId: string;
  squadId: string;
  rallyId: RallyId;
  position: Point | null;
  appliedTick: number;
}

export type G4DeploymentPoolStatus = 'RESERVE' | 'ALIVE' | 'DEAD';

export interface G4DeploymentPoolEntry {
  squadId: string;
  role: GameplayRole;
  status: G4DeploymentPoolStatus;
  rallyId: RallyId | null;
}

export interface G4DeploymentPoolSnapshot {
  mode: G4DeploymentMode;
  total: number;
  reserve: number;
  alive: number;
  dead: number;
  entries: readonly Readonly<G4DeploymentPoolEntry>[];
}

export interface G4HalfResult {
  reason: G4HalfEndReason;
  timingProfile: G4TimingProfileId;
  releaseRecordEligible: boolean;
  elapsedCombatTime: number;
  remainingCombatTime: number;
  attackerScore: number;
  defenderScore: number;
  barracksOwner: 'BLUE' | 'RED';
  workshopOwner: 'BLUE' | 'RED';
  granaryOwner: 'BLUE' | 'RED';
  commandProgress: number;
  attackerLosses: number;
  defenderLosses: number;
  reinforcementCount: number;
  aiReserveResponses: number;
  secondaryEffects: G4SecondaryEffectTelemetryByObjective;
}

export interface G4PlaythroughMetrics {
  route: G4PlaythroughRoute | null;
  rallyPair: string;
  primaryRally: RallyId;
  secondaryRally: RallyId;
  secondaryCaptureOrder: readonly ObjectiveId[];
  commandCaptureStartedAt: number | null;
  usedHold: boolean;
  usedRetreat: boolean;
  secondaryEffects: G4SecondaryEffectTelemetryByObjective;
}

export interface G4HalfSnapshot {
  phase: G4HalfPhase;
  deploymentPool: Readonly<G4DeploymentPoolSnapshot>;
  timing: Readonly<G4TimingProfile>;
  preparationElapsed: number;
  remainingPreparationTime: number;
  combatElapsed: number;
  remainingCombatTime: number;
  currentAttackerScorePreview: number;
  deployments: readonly G4DeploymentState[];
  runtime: Readonly<FrontierVillageSnapshot>;
  result: Readonly<G4HalfResult> | null;
  metrics: Readonly<G4PlaythroughMetrics>;
}

export type G4TraceEventKind =
  | 'DEPLOYMENT_ASSIGNED'
  | 'COMBAT_SQUAD_DEPLOYED'
  | 'PREPARATION_STARTED'
  | 'EARLY_START'
  | 'COMBAT_STARTED'
  | 'PLAYER_COMMAND_ISSUED'
  | 'PLAYER_COMMAND_RESULT'
  | 'SECONDARY_CAPTURED'
  | 'SECONDARY_EFFECT_ACTIVATED'
  | 'REINFORCEMENT_OBSERVED'
  | 'COMMAND_CAPTURE_STARTED'
  | 'SQUAD_LOST'
  | 'AI_RESERVE_RESPONSE'
  | 'HALF_RESULT';

export interface G4TraceEvent {
  sequence: number;
  tick: number;
  timeSeconds: number;
  kind: G4TraceEventKind;
  message: string;
  details?: Readonly<Record<string, unknown>>;
}

export interface G4FullTrace {
  mapId: 'MAP01_FRONTIER_VILLAGE';
  timingProfile: G4TimingProfileId;
  config: { primaryRally: RallyId; secondaryRally: RallyId };
  metrics: Readonly<G4PlaythroughMetrics>;
  result: Readonly<G4HalfResult> | null;
  g4Events: readonly G4TraceEvent[];
  g3Events: readonly G3TraceEvent[];
}

export interface G4IssuedPlayerCommand {
  commandId: string;
  command: GameplayCommand;
  immediateResult: CommandResult | null;
}

