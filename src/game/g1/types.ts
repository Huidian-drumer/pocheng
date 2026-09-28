export type ControlFaction = 'BLUE' | 'RED';

export type GameplayRole = 'infantry' | 'spearman' | 'archer' | 'shield';

export interface Point {
  x: number;
  y: number;
}

export type GameplayCommand =
  | { kind: 'SELECT'; squadId: string }
  | { kind: 'MOVE'; squadId: string; target: Point }
  | { kind: 'ATTACK'; squadId: string; targetSquadId: string }
  | { kind: 'HOLD'; squadId: string }
  | { kind: 'RETREAT'; squadId: string };

export interface CommandEnvelope<TCommand extends GameplayCommand = GameplayCommand> {
  commandId: string;
  actorId: string;
  faction: ControlFaction;
  issuedTick: number;
  command: TCommand;
}

export type CommandReasonCode =
  | 'OK'
  | 'INVALID_ACTOR'
  | 'WRONG_FACTION'
  | 'UNIT_NOT_FOUND'
  | 'UNIT_DEAD'
  | 'INVALID_TARGET'
  | 'INVALID_POSITION'
  | 'UNREACHABLE'
  | 'COMMAND_NOT_ALLOWED'
  | 'DUPLICATE_COMMAND'
  | 'NOT_ENOUGH_RESOURCE';

export interface CommandResult {
  accepted: boolean;
  commandId: string;
  reasonCode: CommandReasonCode;
  debugMessage: string;
  appliedTick: number;
  affectedEntityIds?: string[];
}

export type SquadOrderKind =
  | 'IDLE'
  | 'MOVING'
  | 'ATTACKING'
  | 'HOLDING'
  | 'RETREATING'
  | 'DEAD';

export interface SquadTarget {
  kind: 'SQUAD';
  squadId: string;
}

export interface SquadState {
  squadId: string;
  memberIds: string[];
  faction: ControlFaction;
  role: GameplayRole;
  alive: boolean;
  hp: number;
  maxHp: number;
  position: Point;
  order: SquadOrderKind;
  path: Point[];
  target: SquadTarget | null;
  holdAnchor: Point | null;
  rally: Point;
  cooldown: number;
}

export interface CommandPointState {
  initial: number;
  current: number;
  max: number;
}

export interface VillageControlState {
  tick: number;
  fixedStepSeconds: number;
  commandPoints: Record<ControlFaction, CommandPointState>;
  squads: SquadState[];
}

export interface PlayerInteractionState {
  selectedSquadId: string | null;
  selectedUnitIds: string[];
}

export interface ActorBinding {
  actorId: string;
  faction: ControlFaction;
}
