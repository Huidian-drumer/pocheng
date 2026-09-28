import type { GameplayRole } from '../../game/g1/types';
import type { ObjectiveId, ObjectiveObservationView, RallyId } from '../../game/g2/types';
import type { DeploymentBattleState } from '../../game/g4/DeploymentBattleController';
import type { G4HalfSnapshot } from '../../game/g4/types';
import {
  G45_PRESENTATION_PROTOCOL_VERSION,
  type GameplayPresentationEvent,
  type GameplayPresentationEventBatch,
  type GameplayPresentationEventKind,
} from './GameplayPresentationContract';

export interface G45PresentationFrameState {
  readonly gameplay: Readonly<G4HalfSnapshot>;
  readonly observation: Readonly<ObjectiveObservationView>;
  readonly interaction: Readonly<DeploymentBattleState>;
}

const DEFAULT_EVENT_CAPACITY = 2_048;

/**
 * Derives presentation-only feedback from consecutive authoritative 50ms
 * states. Poll cadence never influences which gameplay transitions are seen.
 */
export class G45PresentationEventBuffer {
  private readonly capacity: number;
  private readonly events: GameplayPresentationEvent[] = [];
  private readonly admittedSquadIds = new Set<string>();
  private sequence = 0;
  private matchId = '';
  private pendingRallyObjective: ObjectiveId | null = null;

  public constructor(capacity = DEFAULT_EVENT_CAPACITY) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError('Presentation event capacity must be a positive integer.');
    }
    this.capacity = capacity;
  }

  public initialize(matchId: string, frame: Readonly<G45PresentationFrameState>): void {
    this.matchId = matchId;
    this.admittedSquadIds.clear();
    for (const squad of frame.observation.squads) this.admittedSquadIds.add(squad.squadId);
    this.pendingRallyObjective = null;
  }

  public reset(matchId: string, frame: Readonly<G45PresentationFrameState>): void {
    this.events.length = 0;
    this.initialize(matchId, frame);
  }

  public observeTransition(
    before: Readonly<G45PresentationFrameState>,
    after: Readonly<G45PresentationFrameState>,
  ): void {
    const beforeObserved = new Map(before.observation.squads
      .map((squad) => [squad.squadId, squad] as const));
    const afterObserved = new Map(after.observation.squads
      .map((squad) => [squad.squadId, squad] as const));
    const afterAuthoritative = new Map(after.gameplay.runtime.control.squads
      .map((squad) => [squad.squadId, squad] as const));

    for (const squad of after.observation.squads) {
      if (!this.admittedSquadIds.has(squad.squadId)) {
        this.admittedSquadIds.add(squad.squadId);
        for (const unitId of squad.memberIds) {
          this.push(after, 'UNIT_SPAWNED', {
            unitId,
            squadId: squad.squadId,
            details: { faction: squad.faction, role: squad.role, presentationAdmission: true },
          });
        }
      }
    }

    for (const [squadId, previous] of beforeObserved) {
      // A formerly visible enemy may be removed from the next observation on
      // death. Consult authority only for that already-observed id.
      const current = afterObserved.get(squadId) ?? afterAuthoritative.get(squadId);
      if (!current) continue;
      if (previous.alive && !current.alive) {
        for (const unitId of previous.memberIds) {
          this.push(after, 'UNIT_DIED', { unitId, squadId });
        }
      }
      if (current.alive && previous.order !== 'ATTACKING' && current.order === 'ATTACKING') {
        for (const unitId of current.memberIds) {
          this.push(after, 'ATTACK_STARTED', {
            unitId,
            squadId,
            details: current.target ? { targetSquadId: current.target.squadId } : undefined,
          });
        }
      }
      if (current.hp < previous.hp) {
        for (const unitId of current.memberIds) {
          this.push(after, 'HIT', {
            unitId,
            squadId,
            details: {
              amount: previous.hp - current.hp,
              fromHp: previous.hp,
              toHp: current.hp,
            },
          });
        }
      }
    }

    const beforeObjectives = new Map(before.observation.objectives
      .map((objective) => [objective.id, objective] as const));
    for (const objective of after.observation.objectives) {
      const previous = beforeObjectives.get(objective.id);
      if (!previous) continue;
      if (objective.status === 'CAPTURING'
        && (previous.status !== 'CAPTURING'
          || previous.capturingFaction !== objective.capturingFaction)) {
        this.push(after, 'OBJECTIVE_CAPTURE_STARTED', {
          objectiveId: objective.id,
          details: { capturingFaction: objective.capturingFaction },
        });
      }
      if (!previous.contested && objective.contested) {
        this.push(after, 'OBJECTIVE_CONTESTED', { objectiveId: objective.id });
      }
      if (previous.owner !== objective.owner) {
        this.push(after, 'OBJECTIVE_CAPTURED', {
          objectiveId: objective.id,
          details: { previousOwner: previous.owner, owner: objective.owner },
        });
      }
    }

    if (before.interaction.rallyRemaining === 1 && after.interaction.rallyRemaining === 0) {
      const objectiveId = this.pendingRallyObjective ?? undefined;
      this.push(after, 'RALLY_USED', { objectiveId });
      this.push(after, 'RALLY_COMMAND_USED', {
        objectiveId,
        details: { affectedSquadIds: after.interaction.squadTasks.map((task) => task.squadId) },
      });
      this.pendingRallyObjective = null;
    } else if (before.interaction.mode === 'RALLY_PENDING'
      && after.interaction.mode === 'RALLY_TARGET'
      && after.interaction.lastReason === 'COMMAND_REJECTED') {
      this.pendingRallyObjective = null;
    }

    if (before.gameplay.phase !== 'RESULT' && after.gameplay.phase === 'RESULT' && after.gameplay.result) {
      this.push(after, after.gameplay.result.reason === 'CORE_SUCCESS' ? 'CORE_SUCCESS' : 'TIMEOUT', {
        details: {
          attackerScore: after.gameplay.result.attackerScore,
          defenderScore: after.gameplay.result.defenderScore,
        },
      });
    }
  }

  public recordDeploymentSelected(frame: Readonly<G45PresentationFrameState>, role: GameplayRole): void {
    this.push(frame, 'PLAYER_DEPLOYMENT_SELECTED', { details: { role } });
  }

  public recordPlayerDeployed(
    frame: Readonly<G45PresentationFrameState>,
    squadId: string,
    rallyId: RallyId,
    objectiveId: ObjectiveId | null,
  ): void {
    this.push(frame, 'PLAYER_DEPLOYED', {
      squadId,
      objectiveId: objectiveId ?? undefined,
      details: { rallyId },
    });
  }

  public recordRallyRequested(objectiveId: ObjectiveId): void {
    this.pendingRallyObjective = objectiveId;
  }

  public cancelRallyRequest(): void {
    this.pendingRallyObjective = null;
  }

  public getSince(afterSequence = 0): Readonly<GameplayPresentationEventBatch> {
    if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) {
      throw new RangeError('afterSequence must be a non-negative safe integer.');
    }
    return deepFreeze({
      protocolVersion: G45_PRESENTATION_PROTOCOL_VERSION,
      matchId: this.matchId,
      afterSequence,
      latestSequence: this.sequence,
      events: this.events.filter((event) => event.sequence > afterSequence).map((event) => ({ ...event })),
    });
  }

  private push(
    frame: Readonly<G45PresentationFrameState>,
    kind: GameplayPresentationEventKind,
    fields: {
      unitId?: string;
      squadId?: string;
      objectiveId?: ObjectiveId;
      details?: Readonly<Record<string, unknown>>;
    },
  ): void {
    this.sequence += 1;
    const event = deepFreeze({
      protocolVersion: G45_PRESENTATION_PROTOCOL_VERSION,
      sequence: this.sequence,
      matchId: this.matchId,
      tick: frame.gameplay.runtime.tick,
      timeSeconds: simulationTime(frame.gameplay),
      kind,
      ...fields,
    }) satisfies GameplayPresentationEvent;
    this.events.push(event);
    if (this.events.length > this.capacity) this.events.splice(0, this.events.length - this.capacity);
  }
}

function simulationTime(snapshot: Readonly<G4HalfSnapshot>): number {
  return snapshot.phase === 'PREPARATION' ? snapshot.preparationElapsed : snapshot.combatElapsed;
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
