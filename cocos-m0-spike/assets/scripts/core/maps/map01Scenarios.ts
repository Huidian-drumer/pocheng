import type { BattlefieldStructure, PhaseScenario } from '../mapTypes';
import type { BattlePhase } from '../types';

const CAMP_ZONE = { id: 'attacker-main-camp', label: '大型进攻主营地', points: [
  { x: 270, y: 520 }, { x: 930, y: 520 }, { x: 980, y: 642 }, { x: 220, y: 642 },
] };
const OUTER_DEFENSE_ZONE = { id: 'outer-defense', label: '要塞与前沿防区', points: [
  { x: 205, y: 72 }, { x: 995, y: 72 }, { x: 990, y: 382 }, { x: 210, y: 382 },
] };
const DEFENDER_ZONE = { id: 'defender-full-zone', label: '要塞守备与外围据点', points: [
  { x: 205, y: 60 }, { x: 995, y: 60 }, { x: 995, y: 500 }, { x: 205, y: 500 },
] };

const CAMP_STRUCTURES: BattlefieldStructure[] = [
  { id: 'camp-command', kind: 'command-tent', position: { x: 600, y: 606 }, size: 72, faction: 'player' },
  { id: 'camp-tent-west-a', kind: 'field-tent', position: { x: 430, y: 590 }, size: 46, rotation: -0.12, faction: 'player' },
  { id: 'camp-tent-west-b', kind: 'field-tent', position: { x: 355, y: 620 }, size: 40, rotation: 0.1, faction: 'player' },
  { id: 'camp-tent-east-a', kind: 'field-tent', position: { x: 770, y: 590 }, size: 46, rotation: 0.12, faction: 'player' },
  { id: 'camp-tent-east-b', kind: 'field-tent', position: { x: 845, y: 620 }, size: 40, rotation: -0.1, faction: 'player' },
  { id: 'camp-supply-west', kind: 'supply-stack', position: { x: 315, y: 565 }, size: 38, faction: 'player' },
  { id: 'camp-supply-east', kind: 'supply-stack', position: { x: 875, y: 560 }, size: 38, faction: 'player' },
  { id: 'camp-siege-west', kind: 'siege-rack', position: { x: 480, y: 548 }, size: 44, faction: 'player' },
  { id: 'camp-siege-east', kind: 'siege-rack', position: { x: 720, y: 548 }, size: 44, faction: 'player' },
  { id: 'camp-standard', kind: 'muster-standard', position: { x: 600, y: 535 }, size: 44, faction: 'player' },
  { id: 'camp-fire-west', kind: 'brazier', position: { x: 530, y: 580 }, size: 22, faction: 'player' },
  { id: 'camp-fire-east', kind: 'brazier', position: { x: 670, y: 580 }, size: 22, faction: 'player' },
];

const FORTRESS_STRUCTURES: BattlefieldStructure[] = [
  { id: 'wall-west', kind: 'stone-wall', position: { x: 385, y: 188 }, size: 330, faction: 'enemy' },
  { id: 'wall-east', kind: 'stone-wall', position: { x: 815, y: 188 }, size: 330, faction: 'enemy' },
  { id: 'gatehouse', kind: 'gatehouse', position: { x: 600, y: 188 }, size: 108, faction: 'enemy' },
  { id: 'west-tower', kind: 'wall-tower', position: { x: 225, y: 188 }, size: 58, faction: 'enemy' },
  { id: 'west-mid-tower', kind: 'wall-tower', position: { x: 515, y: 188 }, size: 48, faction: 'enemy' },
  { id: 'east-mid-tower', kind: 'wall-tower', position: { x: 685, y: 188 }, size: 48, faction: 'enemy' },
  { id: 'east-tower', kind: 'wall-tower', position: { x: 975, y: 188 }, size: 58, faction: 'enemy' },
  { id: 'west-stair-tower', kind: 'stair-tower', position: { x: 330, y: 150 }, size: 42, faction: 'enemy' },
  { id: 'east-stair-tower', kind: 'stair-tower', position: { x: 870, y: 150 }, size: 42, faction: 'enemy' },
  { id: 'inner-keep', kind: 'keep', position: { x: 600, y: 92 }, size: 96, faction: 'enemy' },
  { id: 'west-bridge', kind: 'bridge', position: { x: 310, y: 385 }, size: 82 },
  { id: 'east-bridge', kind: 'bridge', position: { x: 890, y: 385 }, size: 82 },
];

const DEFENSE_WEAPONS = [
  { id: 'west-heavy-ballista', label: '西墙重弩炮', type: 'heavy-ballista' as const, position: { x: 390, y: 188 }, layer: 'wall' as const, faction: 'enemy' as const, priority: 'siege' as const },
  { id: 'gatehouse-fire', label: '门楼重型火力点', type: 'gatehouse-fire' as const, position: { x: 600, y: 176 }, layer: 'wall' as const, faction: 'enemy' as const, priority: 'siege' as const },
  { id: 'east-light-ballista', label: '东墙轻弩位', type: 'light-ballista' as const, position: { x: 835, y: 188 }, layer: 'wall' as const, faction: 'enemy' as const, priority: 'units' as const },
  { id: 'west-rockfall', label: '西墙落石', type: 'rockfall' as const, position: { x: 455, y: 188 }, layer: 'wall' as const, faction: 'enemy' as const, charges: 2, priority: 'units' as const },
  { id: 'gate-rockfall', label: '门楼滚木', type: 'rockfall' as const, position: { x: 565, y: 188 }, layer: 'wall' as const, faction: 'enemy' as const, charges: 2, priority: 'units' as const },
];

function structuresFor(playerDefends: boolean): BattlefieldStructure[] {
  const fortressFaction: 'player' | 'enemy' = playerDefends ? 'player' : 'enemy';
  const campFaction: 'player' | 'enemy' = playerDefends ? 'enemy' : 'player';
  return [...CAMP_STRUCTURES.map((item) => ({ ...item, faction: campFaction })), ...FORTRESS_STRUCTURES.map((item) => item.faction ? { ...item, faction: fortressFaction } : item)];
}

export const MAP01_ATTACK_SCENARIO: PhaseScenario = {
  id: 'MAP01_FROZEN_ATTACK', phase: 'attack', playerRole: 'attacker', enemyRole: 'defender',
  objective: { id: 'fortress-core', owner: 'enemy', label: '要塞核心旗帜', position: { x: 600, y: 82 }, radius: 30, maxHp: 1200 },
  deploymentZones: { player: [CAMP_ZONE], enemy: [OUTER_DEFENSE_ZONE] },
  spawnZones: { player: [CAMP_ZONE], enemy: [OUTER_DEFENSE_ZONE] },
  spawnPoints: { player: [{ x: 520, y: 590 }, { x: 600, y: 560 }, { x: 680, y: 590 }], enemy: [{ x: 355, y: 300 }, { x: 600, y: 285 }, { x: 845, y: 300 }] },
  initialStrongpointOwners: { A: null, B: 'enemy', C: 'enemy', D: 'enemy' },
  activeStructures: structuresFor(false),
  presetFortifications: [
    { id: 'b-cover', faction: 'enemy', type: 'cover', position: { x: 350, y: 275 }, rotation: -0.1 },
    { id: 'c-stakes', faction: 'enemy', type: 'stakes', position: { x: 600, y: 255 } },
    { id: 'd-barricade', faction: 'enemy', type: 'barricade', position: { x: 845, y: 270 }, rotation: 0.12 },
  ],
  defenseWeapons: DEFENSE_WEAPONS,
  initialUnits: [
    { faction: 'enemy', type: 'infantry', position: { x: 355, y: 315 }, layer: 'ground' },
    { faction: 'enemy', type: 'infantry', position: { x: 600, y: 305 }, layer: 'ground' },
    { faction: 'enemy', type: 'archer', position: { x: 845, y: 315 }, layer: 'ground' },
    { faction: 'enemy', type: 'archer', position: { x: 390, y: 188 }, layer: 'wall' },
    { faction: 'enemy', type: 'infantry', position: { x: 600, y: 188 }, layer: 'wall' },
    { faction: 'enemy', type: 'archer', position: { x: 835, y: 188 }, layer: 'wall' },
  ],
  aiBehaviorProfile: 'fortress-defense', cameraHome: { x: 600, y: 575 }, cameraFocus: { x: 600, y: 575 },
};

export const MAP01_DEFENSE_SCENARIO: PhaseScenario = {
  id: 'MAP01_FROZEN_DEFENSE', phase: 'defense', playerRole: 'defender', enemyRole: 'attacker',
  objective: { id: 'fortress-core', owner: 'player', label: '我方要塞核心', position: { x: 600, y: 82 }, radius: 30, maxHp: 1200 },
  deploymentZones: { player: [DEFENDER_ZONE], enemy: [CAMP_ZONE] },
  spawnZones: { player: [DEFENDER_ZONE], enemy: [CAMP_ZONE] },
  spawnPoints: { player: [{ x: 390, y: 188 }, { x: 600, y: 150 }, { x: 835, y: 188 }], enemy: [{ x: 520, y: 590 }, { x: 600, y: 560 }, { x: 680, y: 590 }] },
  initialStrongpointOwners: { A: 'player', B: 'player', C: 'player', D: 'player' },
  activeStructures: structuresFor(true), presetFortifications: [],
  defenseWeapons: DEFENSE_WEAPONS.map((weapon) => ({ ...weapon, faction: 'player' })),
  initialUnits: [
    { faction: 'player', type: 'archer', position: { x: 390, y: 188 }, layer: 'wall' },
    { faction: 'player', type: 'infantry', position: { x: 600, y: 150 }, layer: 'ground' },
    { faction: 'player', type: 'archer', position: { x: 835, y: 188 }, layer: 'wall' },
  ],
  aiBehaviorProfile: 'siege-assault', cameraHome: { x: 600, y: 105 }, cameraFocus: { x: 600, y: 105 },
};

export const MAP01_SCENARIOS: Record<BattlePhase, PhaseScenario> = { attack: MAP01_ATTACK_SCENARIO, defense: MAP01_DEFENSE_SCENARIO };
