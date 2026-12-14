import type {
  BattlePhase, BattleRole, DefenseWeaponType, Faction, FortificationType, Point, UnitLayer, UnitType,
} from './types';

export type RouteKind = 'main' | 'west' | 'east' | 'lateral' | 'inner' | 'flank' | 'rear';
export type ObstacleKind = 'mountain' | 'rock' | 'ruin' | 'water';
export type TerrainKind = 'road' | 'forest' | 'supply' | 'meadow' | 'water' | 'castle';
export interface PolygonArea { id: string; label: string; points: Point[] }
export interface MapObstacle extends PolygonArea { kind: ObstacleKind }
export interface TerrainZone extends PolygonArea { kind: TerrainKind }
export interface RouteHint { id: string; label: string; kind: RouteKind; width: number; points: Point[] }
export interface MapLandmark { id: string; kind: 'tree' | 'rock' | 'ruin-wall' | 'supply-crate'; position: Point; size: number; rotation?: number }

export type StructureKind =
  | 'command-tent' | 'field-tent' | 'supply-stack' | 'muster-standard' | 'brazier' | 'siege-rack'
  | 'stone-wall' | 'wall-tower' | 'gatehouse' | 'keep' | 'stair-tower' | 'bridge'
  | 'watchtower' | 'cheval-de-frise' | 'core-dais' | 'palisade' | 'entry-beacon';
export interface BattlefieldStructure {
  id: string; kind: StructureKind; position: Point; size: number; rotation?: number; faction?: Faction;
}

export interface StrongpointDefinition {
  id: 'A' | 'B' | 'C' | 'D'; label: string; role: string; position: Point; radius: number;
  captureSeconds: number; healingRate: number; reinforcementInterval: number; visionRadius: number;
}
export interface WallSegmentDefinition {
  id: string; label: string; from: Point; to: Point; thickness: number; height: number;
  breachable: boolean; maxHp: number;
}
export interface WallAccessDefinition {
  id: string; kind: 'stairs' | 'ladder-site' | 'breach'; side: 'west' | 'center' | 'east';
  groundPosition: Point; wallPosition: Point; linkedSegmentId?: string;
}
export interface GateDefinition {
  id: string; label: string; position: Point; width: number; depth: number; maxHp: number;
  contestRadius: number; openSeconds: number; closeSeconds: number; repairPerSecond: number;
}
export interface DefenseWeaponPlacement {
  id: string; label: string; type: DefenseWeaponType; position: Point; layer: UnitLayer;
  faction: Faction; charges?: number; priority: 'siege' | 'units';
}

export interface PhaseScenario {
  id: string; phase: BattlePhase; playerRole: BattleRole; enemyRole: BattleRole;
  objective: { id: string; owner: Faction; label: string; position: Point; radius: number; maxHp: number };
  deploymentZones: Record<Faction, PolygonArea[]>; spawnZones: Record<Faction, PolygonArea[]>;
  spawnPoints: Record<Faction, Point[]>; initialStrongpointOwners: Record<'A' | 'B' | 'C' | 'D', Faction | null>;
  activeStructures: BattlefieldStructure[];
  presetFortifications: Array<{ id: string; faction: Faction; type: FortificationType; position: Point; rotation?: number }>;
  defenseWeapons: DefenseWeaponPlacement[];
  initialUnits: Array<{ faction: Faction; type: UnitType; position: Point; layer: UnitLayer }>;
  aiBehaviorProfile: 'fortress-defense' | 'siege-assault'; cameraHome: Point; cameraFocus: Point;
}
export interface MapLabel { text: string; position: Point; align?: 'left' | 'center' | 'right' }
export interface MapDefinition {
  id: string; name: string; subtitle: string; bounds: { width: number; height: number };
  playableArea: PolygonArea; obstacles: MapObstacle[]; terrainZones: TerrainZone[]; routeHints: RouteHint[];
  landmarks: MapLandmark[]; labels: MapLabel[]; strongpoints: StrongpointDefinition[];
  wallWalkArea: PolygonArea; wallSegments: WallSegmentDefinition[]; wallAccesses: WallAccessDefinition[];
  gate: GateDefinition;
}
