import type { GroundNavigationMap } from './groundNavigation';
import { G1_ACTIVE_ROLES, G1_ROLE_DEFINITIONS } from './roleDefinitions';
import type {
  ActorBinding,
  CommandPointState,
  ControlFaction,
  GameplayRole,
  Point,
  SquadState,
  VillageControlState,
} from './types';

const FIXED_STEP_SECONDS = 0.05;
const INITIAL_COMMAND_POINTS = 5;
const MAX_COMMAND_POINTS = 10;

/**
 * Engine-independent input contract for the frozen G1 control kernel.
 * Later gates may provide a different map fixture without changing any of the
 * five G1 command semantics.
 */
export interface ControlSimulationFixture {
  id: string;
  label: string;
  fixedStepSeconds: number;
  map: GroundNavigationMap;
  actors: readonly ActorBinding[];
  commandPointConfig: Readonly<Record<ControlFaction, Readonly<{ initial: number; max: number }>>>;
  initialSquads: readonly SquadState[];
}

export interface VillageControlFixture extends ControlSimulationFixture {
  id: 'VILLAGE_CONTROL_FIXTURE';
  label: 'G1 DEBUG ONLY';
  blueRally: Point;
  redRally: Point;
  unreachablePocket: Point;
}

const rectangle = (left: number, top: number, right: number, bottom: number): Point[] => [
  { x: left, y: top },
  { x: right, y: top },
  { x: right, y: bottom },
  { x: left, y: bottom },
];

const GROUND_MAP: GroundNavigationMap = {
  bounds: { width: 800, height: 480 },
  playableArea: rectangle(20, 20, 780, 460),
  gridSize: 20,
  obstacles: [
    { id: 'sealed-ridge-north', points: rectangle(340, 170, 460, 190) },
    { id: 'sealed-ridge-south', points: rectangle(340, 290, 460, 310) },
    { id: 'sealed-ridge-west', points: rectangle(340, 170, 360, 310) },
    { id: 'sealed-ridge-east', points: rectangle(440, 170, 460, 310) },
    { id: 'north-boulder', points: rectangle(250, 75, 305, 135) },
    { id: 'south-boulder', points: rectangle(495, 345, 555, 405) },
  ],
};

const BLUE_RALLY: Point = { x: 90, y: 240 };
const RED_RALLY: Point = { x: 710, y: 240 };

function createSquad(
  faction: ControlFaction,
  role: GameplayRole,
  index: number,
  position: Point,
  rally: Point,
): SquadState {
  const definition = G1_ROLE_DEFINITIONS[role];
  const squadId = `${faction.toLowerCase()}-${role}-squad`;
  return {
    squadId,
    memberIds: Array.from(
      { length: definition.maxMembers },
      (_, memberIndex) => `${squadId}-member-${memberIndex + 1}`,
    ),
    faction,
    role,
    alive: true,
    hp: definition.maxHp,
    maxHp: definition.maxHp,
    position: { ...position },
    order: 'IDLE',
    path: [],
    target: null,
    holdAnchor: null,
    rally: { ...rally },
    cooldown: index * 0,
  };
}

const INITIAL_SQUADS: readonly SquadState[] = [
  ...G1_ACTIVE_ROLES.map((role, index) => createSquad(
    'BLUE',
    role,
    index,
    { x: 140, y: 120 + index * 80 },
    BLUE_RALLY,
  )),
  ...G1_ACTIVE_ROLES.map((role, index) => createSquad(
    'RED',
    role,
    index,
    { x: 660, y: 120 + index * 80 },
    RED_RALLY,
  )),
];

export const VILLAGE_CONTROL_FIXTURE: VillageControlFixture = {
  id: 'VILLAGE_CONTROL_FIXTURE',
  label: 'G1 DEBUG ONLY',
  fixedStepSeconds: FIXED_STEP_SECONDS,
  map: GROUND_MAP,
  blueRally: BLUE_RALLY,
  redRally: RED_RALLY,
  unreachablePocket: { x: 400, y: 240 },
  actors: [
    { actorId: 'local-player', faction: 'BLUE' },
    { actorId: 'red-test-controller', faction: 'RED' },
  ],
  commandPointConfig: {
    BLUE: { initial: INITIAL_COMMAND_POINTS, max: MAX_COMMAND_POINTS },
    RED: { initial: INITIAL_COMMAND_POINTS, max: MAX_COMMAND_POINTS },
  },
  initialSquads: INITIAL_SQUADS,
};

export function createVillageControlState(
  fixture: ControlSimulationFixture = VILLAGE_CONTROL_FIXTURE,
): VillageControlState {
  const commandPoints = (['BLUE', 'RED'] as const).reduce<Record<ControlFaction, CommandPointState>>(
    (result, faction) => {
      const config = fixture.commandPointConfig[faction];
      result[faction] = { initial: config.initial, current: config.initial, max: config.max };
      return result;
    },
    {
      BLUE: { initial: 0, current: 0, max: 0 },
      RED: { initial: 0, current: 0, max: 0 },
    },
  );

  return {
    tick: 0,
    fixedStepSeconds: fixture.fixedStepSeconds,
    commandPoints,
    squads: fixture.initialSquads.map((squad) => ({
      ...squad,
      memberIds: [...squad.memberIds],
      position: { ...squad.position },
      path: squad.path.map((point) => ({ ...point })),
      target: squad.target ? { ...squad.target } : null,
      holdAnchor: squad.holdAnchor ? { ...squad.holdAnchor } : null,
      rally: { ...squad.rally },
    })),
  };
}
