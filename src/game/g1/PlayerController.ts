import type { ActorBoundCommandPort } from './ControlSimulation';
import type { PlayerCommandMode, PlayerIntent } from './inputIntents';
import { G1_ROLE_DEFINITIONS } from './roleDefinitions';
import type {
  CommandResult,
  GameplayCommand,
  PlayerInteractionState,
  Point,
  SquadState,
  VillageControlState,
} from './types';

const HIT_PADDING = 12;
const MAX_PENDING_SELECTIONS = 256;

export interface PlayerControllerInteractionState extends PlayerInteractionState {
  mode: PlayerCommandMode;
}

export type PlayerControllerInteractionSnapshot = Readonly<
  Omit<PlayerControllerInteractionState, 'selectedUnitIds'>
> & { readonly selectedUnitIds: readonly string[] };

/**
 * Converts local input intent into actor-bound gameplay commands. This class
 * owns selection and command mode only; it never receives mutable Simulation state.
 */
export class PlayerController {
  private interaction: PlayerControllerInteractionState = {
    selectedSquadId: null,
    selectedUnitIds: [],
    mode: 'SELECT',
  };
  private readonly pendingSelections = new Map<string, string>();
  private commandSequence = 0;

  public constructor(
    private readonly commandPort: ActorBoundCommandPort,
    private readonly getSnapshot: () => Readonly<VillageControlState>,
    private readonly onResetRequested?: () => void,
  ) {}

  public handleIntent(intent: PlayerIntent): CommandResult | null {
    this.refreshSelection();
    switch (intent.kind) {
      case 'SET_MODE':
        this.interaction.mode = intent.mode;
        return null;
      case 'WORLD_TAP':
        return this.handleWorldTap(intent.position);
      case 'ISSUE_HOLD':
        return this.issueForSelected('HOLD');
      case 'ISSUE_RETREAT':
        return this.issueForSelected('RETREAT');
      case 'RESET_FIXTURE':
        this.resetInteraction();
        this.onResetRequested?.();
        return null;
    }
  }

  public consumeResults(results: readonly CommandResult[]): void {
    for (const result of results) {
      const requestedSquadId = this.pendingSelections.get(result.commandId);
      if (!requestedSquadId) continue;
      this.pendingSelections.delete(result.commandId);
      if (!result.accepted) continue;
      const squad = this.getSnapshot().squads.find((candidate) => candidate.squadId === requestedSquadId);
      if (!squad?.alive || squad.faction !== this.commandPort.faction) continue;
      this.interaction.selectedSquadId = squad.squadId;
      this.interaction.selectedUnitIds = [...squad.memberIds];
    }
    this.refreshSelection();
  }

  public getInteractionState(): PlayerControllerInteractionSnapshot {
    this.refreshSelection();
    return Object.freeze({ ...this.interaction, selectedUnitIds: Object.freeze([...this.interaction.selectedUnitIds]) });
  }

  public getMode(): PlayerCommandMode {
    return this.interaction.mode;
  }

  private handleWorldTap(position: Point): CommandResult | null {
    const snapshot = this.getSnapshot();
    if (this.interaction.mode === 'SELECT') {
      const squad = this.findSquadAt(snapshot, position);
      if (!squad) {
        this.clearSelection();
        return null;
      }
      return this.issueSelection(squad.squadId);
    }

    const selectedSquadId = this.interaction.selectedSquadId;
    if (!selectedSquadId) return null;
    if (this.interaction.mode === 'MOVE') {
      return this.issue({ kind: 'MOVE', squadId: selectedSquadId, target: { ...position } });
    }

    const target = this.findSquadAt(snapshot, position);
    if (!target) return null;
    return this.issue({ kind: 'ATTACK', squadId: selectedSquadId, targetSquadId: target.squadId });
  }

  private issueSelection(squadId: string): CommandResult | null {
    if (this.pendingSelections.size >= MAX_PENDING_SELECTIONS) return null;
    const commandId = this.nextCommandId();
    const immediate = this.commandPort.issue(commandId, { kind: 'SELECT', squadId });
    if (!immediate) this.pendingSelections.set(commandId, squadId);
    return immediate;
  }

  private issueForSelected(kind: 'HOLD' | 'RETREAT'): CommandResult | null {
    const squadId = this.interaction.selectedSquadId;
    if (!squadId) return null;
    return this.issue({ kind, squadId });
  }

  private issue(command: GameplayCommand): CommandResult | null {
    return this.commandPort.issue(this.nextCommandId(), command);
  }

  private nextCommandId(): string {
    this.commandSequence += 1;
    return `${this.commandPort.actorId}:${this.commandSequence}`;
  }

  private findSquadAt(snapshot: Readonly<VillageControlState>, position: Point): Readonly<SquadState> | null {
    return snapshot.squads
      .filter((squad) => squad.alive)
      .map((squad) => ({ squad, distance: distance(squad.position, position) }))
      .filter(({ squad, distance: hitDistance }) => hitDistance <= G1_ROLE_DEFINITIONS[squad.role].radius + HIT_PADDING)
      .sort((left, right) => left.distance - right.distance || left.squad.squadId.localeCompare(right.squad.squadId))[0]?.squad ?? null;
  }

  private refreshSelection(): void {
    const selectedId = this.interaction.selectedSquadId;
    if (!selectedId) return;
    const selected = this.getSnapshot().squads.find((squad) => squad.squadId === selectedId);
    if (!selected?.alive || selected.faction !== this.commandPort.faction) this.clearSelection();
  }

  private resetInteraction(): void {
    this.pendingSelections.clear();
    this.interaction = { selectedSquadId: null, selectedUnitIds: [], mode: 'SELECT' };
  }

  private clearSelection(): void {
    this.interaction.selectedSquadId = null;
    this.interaction.selectedUnitIds = [];
  }
}

function distance(left: Point, right: Point): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}
