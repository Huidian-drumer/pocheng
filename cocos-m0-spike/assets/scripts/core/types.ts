export type Faction = 'player' | 'enemy';
export type BattlePhase = 'attack' | 'defense';
export type BattleRole = 'attacker' | 'defender';
export type BattleStatus = 'phase-intro' | 'preparation' | 'running' | 'phase-ended' | 'ended';
export type UnitType = 'infantry' | 'archer' | 'cavalry' | 'general';
export type UnitLayer = 'ground' | 'wall';
export type FortificationType = 'cover' | 'stakes' | 'barricade';
export type FogState = 'unexplored' | 'explored' | 'visible';
export type StrongpointStatus = 'neutral' | 'contested' | 'player-controlled' | 'enemy-controlled';
export type GateStatus = 'closed' | 'opening' | 'open' | 'closing' | 'damaged' | 'destroyed' | 'repairing';
export type SiegeWeaponType = 'ram' | 'ladder';
export type SiegeWeaponStatus = 'moving' | 'building' | 'active' | 'attacking' | 'destroyed';
export type DefenseWeaponType = 'heavy-ballista' | 'gatehouse-fire' | 'light-ballista' | 'rockfall';

export interface Point { x: number; y: number }
export interface NavigationWaypoint extends Point { layer: UnitLayer; transition?: boolean }

export interface UnitDefinition {
  type: UnitType; label: string; glyph: string; cost: number; maxHp: number; maxMembers: number;
  speed: number; damage: number; attackRange: number; attackInterval: number; radius: number;
  visionRadius: number; canUseWall: boolean;
}

export interface UnitState {
  id: string; faction: Faction; type: UnitType; hp: number; maxHp: number; members: number; maxMembers: number;
  position: Point; layer: UnitLayer; destination: Point | null; destinationLayer: UnitLayer;
  navigationPath: NavigationWaypoint[]; orderIssuedAt: number; attackCooldown: number;
  holdStrongpointId: string | null; lastDamagedAt: number; logisticsProgress: number;
}

export interface ObjectiveState { id: string; owner: Faction; label: string; hp: number; maxHp: number; position: Point; radius: number }
export interface StrongpointState {
  id: 'A' | 'B' | 'C' | 'D'; label: string; position: Point; radius: number; owner: Faction | null;
  status: StrongpointStatus; captureProgress: number; captureSeconds: number; healingRate: number;
  reinforcementInterval: number; visionRadius: number;
}
export interface GateState {
  id: string; owner: Faction; position: Point; status: GateStatus; hp: number; maxHp: number;
  repairCap: number; transitionProgress: number; emergencyLockRemaining: number; lastDamagedAt: number; repairCount: number;
}
export interface WallSegmentState { id: string; label: string; hp: number; maxHp: number; breachable: boolean; destroyed: boolean }

export interface SiegeWeaponDefinition {
  type: SiegeWeaponType; label: string; cost: number; maxHp: number; speed: number; damage: number;
  attackInterval: number; radius: number; buildSeconds: number;
}
export interface SiegeWeaponState {
  id: string; faction: Faction; type: SiegeWeaponType; hp: number; maxHp: number; position: Point;
  destination: Point; path: Point[]; targetId: string; siteId: string | null; status: SiegeWeaponStatus;
  buildProgress: number; attackCooldown: number; lastDamagedAt: number;
}
export interface DefenseWeaponDefinition { type: DefenseWeaponType; label: string; maxHp: number; damage: number; range: number; attackInterval: number }
export interface DefenseWeaponState {
  id: string; faction: Faction; type: DefenseWeaponType; label: string; position: Point; layer: UnitLayer;
  hp: number; maxHp: number; attackCooldown: number; charges: number; maxCharges: number; priority: 'siege' | 'units';
}

export interface FortificationDefinition {
  type: FortificationType; label: string; shortLabel: string; glyph: string; maxHp: number; radius: number;
  blocksPath: boolean; protection?: number; slowMultiplier?: number; cavalrySlowMultiplier?: number;
}
export interface FortificationState {
  id: string; faction: Faction; type: FortificationType; hp: number; maxHp: number; position: Point;
  rotation: number; locked: boolean; preset: boolean; discoveredBy: Record<Faction, boolean>;
}
export interface FortificationPreviewState { position: Point; legal: boolean; reason: string | null }
export interface LastKnownContact { unitId: string; type: UnitType; faction: Faction; position: Point; expiresAt: number }
export interface VisionSource { position: Point; radius: number }
export interface VisibilityState {
  cellSize: number; columns: number; rows: number; cells: FogState[]; sources: VisionSource[];
  lastKnownContacts: LastKnownContact[];
}
export interface ResourceState { command: number; maxCommand: number; reserves: Record<UnitType, number> }
export interface FeedbackState { id: number; tone: 'info' | 'success' | 'error'; message: string }
export interface HalfResult { phase: BattlePhase; success: boolean; reason: 'flag-destroyed' | 'time-expired'; elapsed: number; objectiveHp: number }
export interface GeneralRosterState { status: 'reserve' | 'deployed' | 'fallen'; unitId: string | null }

export interface BattleState {
  mapId: string; scenarioId: string; matchId: number; sessionId: number; phase: BattlePhase;
  playerRole: BattleRole; enemyRole: BattleRole; status: BattleStatus; winner: Faction | null;
  elapsed: number; introRemaining: number; preparationRemaining: number; transitionRemaining: number;
  halfResults: HalfResult[]; units: UnitState[]; fortifications: FortificationState[];
  strongpoints: StrongpointState[]; gate: GateState; wallSegments: WallSegmentState[];
  siegeWeapons: SiegeWeaponState[]; defenseWeapons: DefenseWeaponState[]; objective: ObjectiveState;
  resources: Record<Faction, ResourceState>; selectedUnitId: string | null; pendingDeployment: UnitType | null;
  pendingSiege: SiegeWeaponType | null; pendingFortification: FortificationType | null;
  fortificationPreview: FortificationPreviewState | null; fortificationLimit: number;
  visibility: Record<Faction, VisibilityState>; roster: { general: GeneralRosterState }; feedback: FeedbackState;
}

export interface FortificationViewState extends Omit<FortificationState, 'hp'> { hp: number | null; visibility: 'owned' | 'visible' | 'known' }
export interface BattleViewState extends Omit<BattleState, 'units' | 'fortifications' | 'resources' | 'visibility'> {
  units: UnitState[]; fortifications: FortificationViewState[]; resources: Pick<Record<Faction, ResourceState>, 'player'>;
  visibility: VisibilityState; visibleEnemyCount: number;
}
export interface ObservationView {
  sessionId: number; phase: BattlePhase; status: BattleStatus; elapsed: number; ownFaction: Faction;
  ownCommand: number; ownUnits: UnitState[]; visibleEnemies: UnitState[];
  visibleEnemyFortifications: FortificationState[]; strongpoints: StrongpointState[]; gate: GateState;
  siegeWeapons: SiegeWeaponState[]; objective: ObjectiveState;
}

export type GameCommand =
  | { kind: 'choose-deployment'; unitType: UnitType }
  | { kind: 'choose-siege'; siegeType: SiegeWeaponType }
  | { kind: 'choose-fortification'; fortificationType: FortificationType }
  | { kind: 'preview-fortification'; position: Point }
  | { kind: 'clear-fortification-preview' }
  | { kind: 'remove-fortification'; fortificationId: string }
  | { kind: 'map-click'; position: Point }
  | { kind: 'deploy-unit'; faction: Faction; unitType: UnitType; position: Point; layer?: UnitLayer }
  | { kind: 'deploy-siege'; faction: Faction; siegeType: SiegeWeaponType; siteId?: string }
  | { kind: 'move-unit'; faction: Faction; unitId: string; destination: Point; layer?: UnitLayer }
  | { kind: 'gate-control'; action: 'open' | 'close' | 'emergency-close' | 'repair' }
  | { kind: 'cancel-interaction' }
  | { kind: 'restart' };

export type SimulationEvent =
  | { kind: 'attack'; sessionId: number; at: number; source: Point; target: Point; damage: number; faction: Faction }
  | { kind: 'death'; sessionId: number; at: number; position: Point; faction: Faction }
  | { kind: 'fortification-hit'; sessionId: number; at: number; source: Point; target: Point; damage: number; faction: Faction }
  | { kind: 'fortification-destroyed'; sessionId: number; at: number; position: Point; faction: Faction }
  | { kind: 'deploy'; sessionId: number; at: number; position: Point; faction: Faction }
  | { kind: 'capture'; sessionId: number; at: number; position: Point; faction: Faction; strongpointId: string }
  | { kind: 'gate'; sessionId: number; at: number; position: Point; faction: Faction; status: GateStatus }
  | { kind: 'structure-hit'; sessionId: number; at: number; source: Point; target: Point; damage: number; faction: Faction }
  | { kind: 'structure-destroyed'; sessionId: number; at: number; position: Point; faction: Faction }
  | { kind: 'battle-ended'; sessionId: number; at: number; winner: Faction }
  | { kind: 'phase-ended'; sessionId: number; at: number; phase: BattlePhase; success: boolean };
