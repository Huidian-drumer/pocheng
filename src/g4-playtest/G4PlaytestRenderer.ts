import type { ControlFaction, GameplayRole, Point, SquadOrderKind } from '../game/g1/types';
import { G1_ROLE_DEFINITIONS } from '../game/g1/roleDefinitions';
import { FRONTIER_VILLAGE_MAP } from '../game/g2/FrontierVillageMap';
import type {
  ObjectiveObservationView,
  ObjectiveId,
  ObjectiveState,
  ObservedSquadView,
  RallyId,
} from '../game/g2/types';
import {
  G42_SELECTION_HIT_PROXY_PX,
  resolveG42HitPriority,
  type G42BattleGroup,
  type G42ContextualOrderKind,
  type G42ContextualTarget,
  type G42SelectionKind,
  type G42SelectionPreset,
} from '../game/g4/G42InteractionController';
import type {
  G4HalfSnapshot,
  G4PlaythroughRoute,
} from '../game/g4/types';

export type G42CanvasHit = { kind: 'OWN_SQUAD'; squadId: string } | G42ContextualTarget;

export interface G42OrderFeedbackMemberView {
  readonly squadId: string;
  readonly from: Point | null;
  readonly destination: Point | null;
}

export interface G42OrderFeedbackView {
  readonly operationId: string;
  readonly kind: G42ContextualOrderKind;
  readonly startedAtMs: number;
  readonly durationMs: number;
  readonly members: readonly G42OrderFeedbackMemberView[];
  readonly enemyTargetSquadId: string | null;
  readonly objectiveId: ObjectiveId | null;
  readonly groundTarget: Point | null;
}

export interface G4PlaytestSceneView {
  readonly snapshot: Readonly<G4HalfSnapshot>;
  readonly observation: Readonly<ObjectiveObservationView>;
  readonly selectedSquadIds: readonly string[];
  readonly selectionKind: G42SelectionKind;
  readonly activeSelectionPreset: G42SelectionPreset;
  readonly groups: Readonly<Record<G42BattleGroup, readonly string[]>>;
  readonly orderFeedback: Readonly<G42OrderFeedbackView> | null;
  readonly nowMs: number;
  readonly debugVisible: boolean;
  readonly lastMessage: string | null;
  readonly qaRoute: G4PlaythroughRoute | null;
  readonly qaMilestone: string | null;
  readonly qaRunning: boolean;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const CANVAS_WIDTH = 1280;
const CANVAS_HEIGHT = 720;
const MAP_FRAME: Readonly<Rect> = Object.freeze({ x: 12, y: 66, width: 970, height: 642 });
const WORLD_SCALE = Math.min(
  MAP_FRAME.width / FRONTIER_VILLAGE_MAP.world.width,
  MAP_FRAME.height / FRONTIER_VILLAGE_MAP.world.height,
);
const WORLD_VIEW: Readonly<Rect> = Object.freeze({
  x: MAP_FRAME.x + (MAP_FRAME.width - FRONTIER_VILLAGE_MAP.world.width * WORLD_SCALE) / 2,
  y: MAP_FRAME.y + (MAP_FRAME.height - FRONTIER_VILLAGE_MAP.world.height * WORLD_SCALE) / 2,
  width: FRONTIER_VILLAGE_MAP.world.width * WORLD_SCALE,
  height: FRONTIER_VILLAGE_MAP.world.height * WORLD_SCALE,
});
const PANEL: Readonly<Rect> = Object.freeze({ x: 994, y: 66, width: 274, height: 642 });

const ROLE_GLYPHS: Readonly<Record<GameplayRole, string>> = Object.freeze({
  infantry: 'I',
  spearman: 'S',
  archer: 'A',
  shield: 'D',
});

const ROLE_LABELS: Readonly<Record<GameplayRole, string>> = Object.freeze({
  infantry: 'INFANTRY',
  spearman: 'SPEARMAN',
  archer: 'ARCHER',
  shield: 'SHIELD',
});

const ORDER_LABELS: Readonly<Record<SquadOrderKind, string>> = Object.freeze({
  IDLE: 'READY',
  MOVING: 'MOVING',
  ATTACKING: 'ATTACKING',
  HOLDING: 'HOLDING',
  RETREATING: 'RETREATING',
  DEAD: 'LOST',
});

const DEPLOYMENT_OFFSETS: readonly Point[] = Object.freeze([
  Object.freeze({ x: -30, y: -18 }),
  Object.freeze({ x: 0, y: 20 }),
  Object.freeze({ x: 30, y: -16 }),
  Object.freeze({ x: -42, y: 17 }),
  Object.freeze({ x: 42, y: 17 }),
  Object.freeze({ x: 0, y: -35 }),
]);

const TREES: readonly Point[] = Object.freeze([
  { x: 105, y: 165 }, { x: 175, y: 255 }, { x: 270, y: 160 }, { x: 1130, y: 135 },
  { x: 1270, y: 180 }, { x: 1370, y: 285 }, { x: 1345, y: 735 }, { x: 1255, y: 875 },
  { x: 1110, y: 930 }, { x: 330, y: 930 }, { x: 165, y: 840 }, { x: 110, y: 700 },
  { x: 300, y: 350 }, { x: 1180, y: 575 }, { x: 330, y: 730 }, { x: 1070, y: 840 },
  { x: 455, y: 170 }, { x: 910, y: 155 }, { x: 1240, y: 370 }, { x: 230, y: 510 },
]);

const ROADS: readonly [Point, Point, Point][] = Object.freeze([
  [{ x: 500, y: 85 }, { x: 540, y: 245 }, { x: 630, y: 320 }],
  [{ x: 500, y: 85 }, { x: 820, y: 180 }, { x: 950, y: 520 }],
  [{ x: 1270, y: 420 }, { x: 1080, y: 430 }, { x: 950, y: 520 }],
  [{ x: 1270, y: 420 }, { x: 1070, y: 700 }, { x: 620, y: 680 }],
  [{ x: 770, y: 1000 }, { x: 730, y: 820 }, { x: 620, y: 680 }],
  [{ x: 770, y: 1000 }, { x: 960, y: 800 }, { x: 950, y: 520 }],
  [{ x: 250, y: 600 }, { x: 410, y: 470 }, { x: 630, y: 320 }],
  [{ x: 250, y: 600 }, { x: 410, y: 730 }, { x: 620, y: 680 }],
  [{ x: 630, y: 320 }, { x: 715, y: 430 }, { x: 755, y: 505 }],
  [{ x: 950, y: 520 }, { x: 850, y: 455 }, { x: 755, y: 505 }],
  [{ x: 620, y: 680 }, { x: 680, y: 560 }, { x: 755, y: 505 }],
  [{ x: 630, y: 320 }, { x: 845, y: 365 }, { x: 950, y: 520 }],
  [{ x: 630, y: 320 }, { x: 515, y: 530 }, { x: 620, y: 680 }],
  [{ x: 950, y: 520 }, { x: 820, y: 720 }, { x: 620, y: 680 }],
]);

/**
 * G4's normal-player presentation. It deliberately consumes the BLUE observation for
 * combat rendering; the complete simulation snapshot is used only for public match data.
 */
export class G4PlaytestRenderer {
  private readonly context: CanvasRenderingContext2D;

  public constructor(private readonly canvas: HTMLCanvasElement) {
    this.canvas.width = CANVAS_WIDTH;
    this.canvas.height = CANVAS_HEIGHT;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('G4 playtest Canvas 2D context is unavailable.');
    this.context = context;
  }

  public render(scene: Readonly<G4PlaytestSceneView>): void {
    const ctx = this.context;
    ctx.save();
    ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    this.drawCanvasBackground();
    this.drawHeader(scene);
    this.drawMap(scene);
    this.drawStatusPanel(scene);
    if (scene.snapshot.phase === 'RESULT') this.drawResultOverlay(scene);
    ctx.restore();
  }

  public containsClientPoint(clientX: number, clientY: number): boolean {
    const point = this.clientToCanvas(clientX, clientY);
    return point.x >= WORLD_VIEW.x
      && point.x <= WORLD_VIEW.x + WORLD_VIEW.width
      && point.y >= WORLD_VIEW.y
      && point.y <= WORLD_VIEW.y + WORLD_VIEW.height;
  }

  public clientToWorld(clientX: number, clientY: number): Point {
    const point = this.clientToCanvas(clientX, clientY);
    return {
      x: clamp((point.x - WORLD_VIEW.x) / WORLD_SCALE, 0, FRONTIER_VILLAGE_MAP.world.width),
      y: clamp((point.y - WORLD_VIEW.y) / WORLD_SCALE, 0, FRONTIER_VILLAGE_MAP.world.height),
    };
  }

  public hitTestSquad(
    scene: Readonly<G4PlaytestSceneView>,
    clientX: number,
    clientY: number,
    faction?: ControlFaction,
  ): string | null {
    if (scene.snapshot.phase === 'PREPARATION' || !this.containsClientPoint(clientX, clientY)) return null;
    const hitRadius = G42_SELECTION_HIT_PROXY_PX / 2;
    const candidates = scene.observation.squads
      .filter((squad) => squad.alive && (faction === undefined || squad.faction === faction))
      .map((squad) => {
        const clientPoint = this.worldToClient(squad.position);
        return { squad, distance: Math.hypot(clientPoint.x - clientX, clientPoint.y - clientY) };
      })
      .filter(({ distance }) => distance <= hitRadius)
      .sort((left, right) => left.distance - right.distance);
    return candidates[0]?.squad.squadId ?? null;
  }

  /** UI is handled by DOM before this method. World hit priority is own > enemy > objective > ground. */
  public resolveContextualTarget(
    scene: Readonly<G4PlaytestSceneView>,
    clientX: number,
    clientY: number,
  ): G42CanvasHit {
    const position = this.clientToWorld(clientX, clientY);
    const own = this.hitTestSquad(scene, clientX, clientY, 'BLUE');
    const enemy = this.hitTestSquad(scene, clientX, clientY, 'RED');
    const objective = scene.observation.objectives
      .map((candidate) => ({
        objective: candidate,
        distance: Math.hypot(candidate.position.x - position.x, candidate.position.y - position.y),
      }))
      .filter(({ objective, distance }) => distance <= objective.radius)
      .sort((left, right) => left.distance - right.distance)[0]?.objective;
    const resolved = resolveG42HitPriority({
      uiConsumed: false,
      ownSquadId: own,
      visibleEnemySquadId: enemy,
      objectiveId: objective?.id,
      ground: position,
    });
    // Ground is always present and DOM controls are consumed before this path,
    // so UI/NONE are defensive fallbacks only.
    if (resolved.kind === 'UI' || resolved.kind === 'NONE') return { kind: 'GROUND', position };
    return resolved;
  }

  private clientToCanvas(clientX: number, clientY: number): Point {
    const bounds = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - bounds.left) / Math.max(1, bounds.width)) * CANVAS_WIDTH,
      y: ((clientY - bounds.top) / Math.max(1, bounds.height)) * CANVAS_HEIGHT,
    };
  }

  private worldToClient(point: Readonly<Point>): Point {
    const bounds = this.canvas.getBoundingClientRect();
    const canvasPoint = {
      x: WORLD_VIEW.x + point.x * WORLD_SCALE,
      y: WORLD_VIEW.y + point.y * WORLD_SCALE,
    };
    return {
      x: bounds.left + (canvasPoint.x / CANVAS_WIDTH) * bounds.width,
      y: bounds.top + (canvasPoint.y / CANVAS_HEIGHT) * bounds.height,
    };
  }

  private drawCanvasBackground(): void {
    const ctx = this.context;
    const background = ctx.createLinearGradient(0, 0, 0, CANVAS_HEIGHT);
    background.addColorStop(0, '#132131');
    background.addColorStop(0.45, '#0b141e');
    background.addColorStop(1, '#070d13');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    ctx.strokeStyle = 'rgba(167, 204, 218, 0.12)';
    ctx.strokeRect(0.5, 0.5, CANVAS_WIDTH - 1, CANVAS_HEIGHT - 1);
  }

  private drawHeader(scene: Readonly<G4PlaytestSceneView>): void {
    const ctx = this.context;
    ctx.fillStyle = '#152333';
    ctx.fillRect(0, 0, CANVAS_WIDTH, 56);
    const blue = ctx.createLinearGradient(0, 0, 285, 0);
    blue.addColorStop(0, 'rgba(46, 169, 241, 0.48)');
    blue.addColorStop(1, 'rgba(46, 169, 241, 0)');
    ctx.fillStyle = blue;
    ctx.fillRect(0, 0, 360, 56);
    const red = ctx.createLinearGradient(CANVAS_WIDTH, 0, CANVAS_WIDTH - 300, 0);
    red.addColorStop(0, 'rgba(225, 83, 75, 0.42)');
    red.addColorStop(1, 'rgba(225, 83, 75, 0)');
    ctx.fillStyle = red;
    ctx.fillRect(CANVAS_WIDTH - 360, 0, 360, 56);

    ctx.textAlign = 'left';
    ctx.font = '900 18px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#78d4ff';
    ctx.fillText('PLAYER ATTACK', 18, 24);
    ctx.font = '700 11px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#a9cfe0';
    ctx.fillText('BLUE · SIX SQUADS', 18, 43);

    const remaining = scene.snapshot.phase === 'PREPARATION'
      ? scene.snapshot.remainingPreparationTime
      : scene.snapshot.remainingCombatTime;
    const phaseLabel = scene.snapshot.phase === 'PREPARATION'
      ? 'DEPLOYMENT PREPARATION'
      : scene.snapshot.phase === 'COMBAT'
        ? 'ATTACK HALF'
        : scene.snapshot.result?.reason === 'CORE_SUCCESS' ? 'CORE SECURED' : 'TIME EXPIRED';
    ctx.textAlign = 'center';
    ctx.font = '900 12px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = scene.snapshot.phase === 'RESULT' ? '#f5d27e' : '#dceaf1';
    ctx.fillText(phaseLabel, 640, 17);
    ctx.font = '900 27px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(formatTime(remaining), 640, 45);
    ctx.font = '800 10px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillStyle = scene.snapshot.timing.releaseRecordEligible ? '#88dba8' : '#ffcf71';
    ctx.fillText(scene.snapshot.timing.id, 777, 22);
    ctx.fillStyle = '#8fa5b4';
    ctx.fillText(`SCORE ${scene.snapshot.currentAttackerScorePreview}`, 777, 40);

    ctx.textAlign = 'right';
    ctx.font = '900 18px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#ff8c82';
    ctx.fillText('AI DEFENSE', CANVAS_WIDTH - 18, 24);
    ctx.font = '700 11px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#dab0ad';
    ctx.fillText('RED · VISIBLE CONTACTS ONLY', CANVAS_WIDTH - 18, 43);
    ctx.textAlign = 'left';
  }

  private drawMap(scene: Readonly<G4PlaytestSceneView>): void {
    const ctx = this.context;
    ctx.save();
    this.roundRect(MAP_FRAME.x, MAP_FRAME.y, MAP_FRAME.width, MAP_FRAME.height, 11);
    ctx.clip();
    ctx.fillStyle = '#0d1820';
    ctx.fillRect(MAP_FRAME.x, MAP_FRAME.y, MAP_FRAME.width, MAP_FRAME.height);

    ctx.translate(WORLD_VIEW.x, WORLD_VIEW.y);
    ctx.scale(WORLD_SCALE, WORLD_SCALE);
    this.drawTerrain();
    this.drawRoads();
    this.drawVillageBoundary();
    this.drawStructures();
    this.drawRallies(scene);
    this.drawObjectives(scene);
    if (scene.snapshot.phase === 'PREPARATION') {
      this.drawPreparationAssignments(scene);
    } else {
      this.drawObservedSquads(scene);
    }
    this.drawOrderFeedback(scene);
    this.drawMapCaption(scene);
    ctx.restore();

    ctx.strokeStyle = 'rgba(149, 190, 207, 0.32)';
    ctx.lineWidth = 1;
    this.roundRect(MAP_FRAME.x + 0.5, MAP_FRAME.y + 0.5, MAP_FRAME.width - 1, MAP_FRAME.height - 1, 11);
    ctx.stroke();
  }

  private drawTerrain(): void {
    const ctx = this.context;
    ctx.fillStyle = '#294838';
    this.polygon(FRONTIER_VILLAGE_MAP.groundNavigation.playableArea);
    ctx.fill();
    const light = ctx.createRadialGradient(760, 500, 90, 760, 500, 760);
    light.addColorStop(0, 'rgba(169, 160, 97, 0.40)');
    light.addColorStop(0.58, 'rgba(110, 132, 76, 0.22)');
    light.addColorStop(1, 'rgba(7, 31, 31, 0.37)');
    ctx.fillStyle = light;
    this.polygon(FRONTIER_VILLAGE_MAP.groundNavigation.playableArea);
    ctx.fill();
    ctx.strokeStyle = 'rgba(190, 216, 157, 0.28)';
    ctx.lineWidth = 5;
    this.polygon(FRONTIER_VILLAGE_MAP.groundNavigation.playableArea);
    ctx.stroke();
    for (const tree of TREES) this.drawTree(tree.x, tree.y);
  }

  private drawRoads(): void {
    const ctx = this.context;
    ctx.lineCap = 'round';
    for (const [from, control, to] of ROADS) {
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.quadraticCurveTo(control.x, control.y, to.x, to.y);
      ctx.strokeStyle = 'rgba(32, 27, 21, 0.34)';
      ctx.lineWidth = 38;
      ctx.stroke();
      ctx.strokeStyle = '#a48f64';
      ctx.lineWidth = 29;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(233, 218, 164, 0.22)';
      ctx.lineWidth = 5;
      ctx.setLineDash([18, 22]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  private drawVillageBoundary(): void {
    const ctx = this.context;
    ctx.fillStyle = 'rgba(214, 173, 95, 0.09)';
    this.polygon(FRONTIER_VILLAGE_MAP.villageDefenseArea);
    ctx.fill();
    ctx.strokeStyle = 'rgba(83, 54, 34, 0.66)';
    ctx.lineWidth = 10;
    ctx.setLineDash([24, 11]);
    this.polygon(FRONTIER_VILLAGE_MAP.villageDefenseArea);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(242, 195, 111, 0.34)';
    ctx.lineWidth = 2;
    this.polygon(FRONTIER_VILLAGE_MAP.villageDefenseArea);
    ctx.stroke();
  }

  private drawStructures(): void {
    for (const obstacle of FRONTIER_VILLAGE_MAP.groundNavigation.obstacles) {
      const bounds = this.boundsOf(obstacle.points);
      if (obstacle.id.includes('palisade')) this.drawPalisade(bounds);
      else this.drawBuilding(bounds, obstacle.id);
    }
  }

  private drawPalisade(bounds: Bounds): void {
    const ctx = this.context;
    const width = bounds.right - bounds.left;
    const height = bounds.bottom - bounds.top;
    ctx.fillStyle = 'rgba(14, 11, 8, 0.35)';
    ctx.fillRect(bounds.left + 7, bounds.top + 8, width, height);
    ctx.fillStyle = '#65452b';
    ctx.fillRect(bounds.left, bounds.top, width, height);
    ctx.strokeStyle = '#b78046';
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 7]);
    ctx.strokeRect(bounds.left + 1.5, bounds.top + 1.5, width - 3, height - 3);
    ctx.setLineDash([]);
  }

  private drawBuilding(bounds: Bounds, id: string): void {
    const ctx = this.context;
    const width = bounds.right - bounds.left;
    const height = bounds.bottom - bounds.top;
    ctx.fillStyle = 'rgba(12, 13, 12, 0.38)';
    ctx.fillRect(bounds.left + 9, bounds.top + 11, width, height);
    ctx.fillStyle = '#61472f';
    ctx.fillRect(bounds.left, bounds.top, width, height);
    ctx.fillStyle = id.includes('granary')
      ? '#ad6e3a'
      : id.includes('command') ? '#9e4e38' : id.includes('barracks') ? '#8b5336' : '#76513a';
    ctx.beginPath();
    ctx.moveTo(bounds.left - 7, bounds.top + height * 0.2);
    ctx.lineTo(bounds.left + width * 0.5, bounds.top - 12);
    ctx.lineTo(bounds.right + 7, bounds.top + height * 0.2);
    ctx.lineTo(bounds.right - 2, bounds.bottom - 4);
    ctx.lineTo(bounds.left + 2, bounds.bottom - 4);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#dba86b';
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  private drawTree(x: number, y: number): void {
    const ctx = this.context;
    ctx.fillStyle = 'rgba(4, 18, 16, 0.34)';
    ctx.beginPath();
    ctx.ellipse(x + 10, y + 12, 28, 15, 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#163f31';
    ctx.beginPath();
    ctx.moveTo(x, y - 31);
    ctx.lineTo(x - 23, y + 20);
    ctx.lineTo(x + 23, y + 20);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#2e6847';
    ctx.beginPath();
    ctx.moveTo(x - 3, y - 24);
    ctx.lineTo(x - 16, y + 9);
    ctx.lineTo(x + 13, y + 9);
    ctx.closePath();
    ctx.fill();
  }

  private drawRallies(scene: Readonly<G4PlaytestSceneView>): void {
    const ctx = this.context;
    for (const runtime of scene.snapshot.runtime.rallies) {
      const zone = FRONTIER_VILLAGE_MAP.rallies[runtime.id].deploymentZone;
      const primary = runtime.identity === 'PRIMARY_RALLY';
      const secondary = runtime.identity === 'SECONDARY_RALLY';
      const color = primary ? '#2fc7ff' : secondary ? '#9ee8ff' : '#74818a';
      ctx.beginPath();
      ctx.arc(zone.center.x, zone.center.y, zone.radius, 0, Math.PI * 2);
      ctx.fillStyle = runtime.active ? 'rgba(37, 179, 230, 0.19)' : 'rgba(69, 77, 82, 0.13)';
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = primary ? 7 : 4;
      if (!primary) ctx.setLineDash(secondary ? [14, 8] : [5, 10]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (!runtime.active) {
        ctx.strokeStyle = 'rgba(137, 149, 157, 0.47)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(zone.center.x - 23, zone.center.y - 23);
        ctx.lineTo(zone.center.x + 23, zone.center.y + 23);
        ctx.moveTo(zone.center.x + 23, zone.center.y - 23);
        ctx.lineTo(zone.center.x - 23, zone.center.y + 23);
        ctx.stroke();
      }
      ctx.textAlign = 'center';
      ctx.font = '900 18px Inter, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#f0f8fc';
      ctx.fillText(runtime.id.replace('_RALLY', ''), zone.center.x, zone.center.y - zone.radius - 12);
      ctx.font = '800 12px Inter, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = color;
      ctx.fillText(primary ? 'PRIMARY' : secondary ? 'SECONDARY' : 'INACTIVE', zone.center.x, zone.center.y + zone.radius + 20);
    }
    ctx.textAlign = 'left';
  }

  private drawObjectives(scene: Readonly<G4PlaytestSceneView>): void {
    for (const objective of scene.observation.objectives) this.drawObjective(objective);
  }

  private drawObjective(state: Readonly<ObjectiveState & { position: Point; radius: number }>): void {
    const ctx = this.context;
    const ownerColor = state.owner === 'BLUE' ? '#4ec7ff' : '#ff746b';
    const statusColor = state.contested ? '#ffd166' : state.capturingFaction === 'BLUE' ? '#66efd0' : state.capturingFaction === 'RED' ? '#ff9c78' : ownerColor;
    ctx.beginPath();
    ctx.arc(state.position.x, state.position.y, state.radius + 8, 0, Math.PI * 2);
    ctx.fillStyle = state.contested ? 'rgba(255, 194, 73, 0.25)' : 'rgba(8, 15, 20, 0.58)';
    ctx.fill();
    ctx.strokeStyle = statusColor;
    ctx.lineWidth = state.kind === 'PRIMARY' ? 8 : 6;
    ctx.stroke();
    if (state.captureProgress > 0) {
      ctx.beginPath();
      ctx.arc(
        state.position.x,
        state.position.y,
        state.radius + 17,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * state.captureProgress,
      );
      ctx.strokeStyle = statusColor;
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.font = state.kind === 'PRIMARY' ? '900 18px Inter, sans-serif' : '900 14px Inter, sans-serif';
    ctx.fillStyle = '#f6fbfd';
    ctx.fillText(state.id, state.position.x, state.position.y + 5);
    ctx.font = '800 11px Inter, sans-serif';
    ctx.fillStyle = statusColor;
    const status = state.contested
      ? `CONTESTED ${Math.round(state.captureProgress * 100)}%`
      : state.captureProgress > 0
        ? `${state.capturingFaction ?? ''} CAPTURE ${Math.round(state.captureProgress * 100)}%`
        : `${state.owner} CONTROL`;
    ctx.fillText(status, state.position.x, state.position.y + state.radius + 27);
    ctx.textAlign = 'left';
  }

  private drawPreparationAssignments(scene: Readonly<G4PlaytestSceneView>): void {
    const assignedByRally = new Map<RallyId, number>();
    for (const deployment of scene.snapshot.deployments) {
      if (!deployment.rallyId) continue;
      const slot = assignedByRally.get(deployment.rallyId) ?? 0;
      assignedByRally.set(deployment.rallyId, slot + 1);
      const center = FRONTIER_VILLAGE_MAP.rallies[deployment.rallyId].deploymentZone.center;
      const offset = DEPLOYMENT_OFFSETS[slot] ?? { x: 0, y: 0 };
      this.drawSquadToken({
        squadId: deployment.squadId,
        faction: 'BLUE',
        role: deployment.role,
        alive: true,
        hp: G1_ROLE_DEFINITIONS[deployment.role].maxHp,
        maxHp: G1_ROLE_DEFINITIONS[deployment.role].maxHp,
        memberIds: [],
        position: { x: center.x + offset.x, y: center.y + offset.y },
        order: 'IDLE',
        path: [],
        target: null,
        holdAnchor: null,
        rally: center,
        cooldown: 0,
        visibility: 'OWN',
      }, false, true, groupForSquad(scene, deployment.squadId));
    }
  }

  private drawObservedSquads(scene: Readonly<G4PlaytestSceneView>): void {
    const own = scene.observation.squads.filter((squad) => squad.faction === 'BLUE' && squad.alive);
    const contacts = scene.observation.squads.filter((squad) => squad.faction === 'RED' && squad.alive);
    for (const squad of own) {
      if (squad.path.length > 0) this.drawPath(squad);
    }
    for (const squad of contacts) this.drawSquadToken(squad, false, false, null);
    for (const squad of own) {
      this.drawSquadToken(
        squad,
        scene.selectedSquadIds.includes(squad.squadId),
        false,
        groupForSquad(scene, squad.squadId),
      );
    }
  }

  private drawPath(squad: Readonly<ObservedSquadView>): void {
    const ctx = this.context;
    ctx.strokeStyle = 'rgba(80, 202, 255, 0.54)';
    ctx.lineWidth = 4;
    ctx.setLineDash([10, 10]);
    ctx.beginPath();
    ctx.moveTo(squad.position.x, squad.position.y);
    for (const waypoint of squad.path) ctx.lineTo(waypoint.x, waypoint.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private drawSquadToken(
    squad: Readonly<ObservedSquadView>,
    selected: boolean,
    planned: boolean,
    group: G42BattleGroup | null,
  ): void {
    const ctx = this.context;
    const color = squad.faction === 'BLUE' ? '#44c4ff' : '#ff6961';
    const dark = squad.faction === 'BLUE' ? '#07547e' : '#842f2b';
    ctx.fillStyle = 'rgba(3, 9, 13, 0.46)';
    ctx.beginPath();
    ctx.ellipse(squad.position.x + 6, squad.position.y + 11, 26, 13, 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(squad.position.x, squad.position.y, 22, 0, Math.PI * 2);
    ctx.fillStyle = planned ? 'rgba(8, 74, 111, 0.78)' : dark;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = selected ? 7 : planned ? 4 : 4;
    if (planned) ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
    if (selected) {
      ctx.beginPath();
      ctx.arc(squad.position.x, squad.position.y, 32, 0, Math.PI * 2);
      ctx.strokeStyle = group === 'SECONDARY' ? '#dcb7ff' : '#fff0a5';
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 18px Inter, sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(ROLE_GLYPHS[squad.role], squad.position.x, squad.position.y + 1);
    ctx.fillStyle = '#0b141a';
    ctx.fillRect(squad.position.x - 26, squad.position.y - 34, 52, 7);
    ctx.fillStyle = color;
    ctx.fillRect(squad.position.x - 26, squad.position.y - 34, 52 * clamp(squad.hp / squad.maxHp, 0, 1), 7);
    ctx.font = '800 10px Inter, sans-serif';
    ctx.fillStyle = planned ? '#bce9ff' : '#f6fafc';
    ctx.fillText(planned ? 'DEPLOY' : ORDER_LABELS[squad.order], squad.position.x, squad.position.y + 35);
    if (group && (planned || selected)) {
      ctx.beginPath();
      ctx.arc(squad.position.x + 25, squad.position.y - 24, 10, 0, Math.PI * 2);
      ctx.fillStyle = group === 'PRIMARY' ? '#ffe596' : '#d9adff';
      ctx.fill();
      ctx.font = '900 10px Inter, sans-serif';
      ctx.fillStyle = '#14202a';
      ctx.fillText(group === 'PRIMARY' ? 'P' : 'S', squad.position.x + 25, squad.position.y - 23);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  private drawOrderFeedback(scene: Readonly<G4PlaytestSceneView>): void {
    const feedback = scene.orderFeedback;
    if (!feedback) return;
    const age = Math.max(0, scene.nowMs - feedback.startedAtMs);
    const fadeStart = feedback.durationMs * 0.55;
    const alpha = clamp(1 - Math.max(0, age - fadeStart) / Math.max(1, feedback.durationMs - fadeStart), 0, 1);
    if (alpha <= 0) return;
    const ctx = this.context;
    const pulse = 1 + Math.sin(age / 90) * 0.12;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const targetColor = feedback.kind === 'ATTACK' ? '#ff857c'
      : feedback.kind === 'RETREAT' ? '#d4a2ff'
        : feedback.kind === 'HOLD' ? '#f2d187' : '#75dcff';
    for (const member of feedback.members) {
      if (member.from && member.destination && feedback.kind !== 'HOLD') {
        this.drawDirectionArrow(member.from, member.destination, targetColor);
      }
      if (member.destination) {
        ctx.beginPath();
        ctx.arc(member.destination.x, member.destination.y, 12 * pulse, 0, Math.PI * 2);
        ctx.strokeStyle = targetColor;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      if (feedback.kind === 'HOLD' && member.from) {
        ctx.beginPath();
        ctx.arc(member.from.x, member.from.y, 38 * pulse, 0, Math.PI * 2);
        ctx.strokeStyle = '#f2d187';
        ctx.lineWidth = 4;
        ctx.stroke();
      }
    }

    if (feedback.groundTarget) this.drawTargetMarker(feedback.groundTarget, 'MOVE', targetColor, pulse);
    if (feedback.enemyTargetSquadId) {
      const enemy = scene.observation.squads.find((candidate) => candidate.squadId === feedback.enemyTargetSquadId);
      if (enemy?.alive) this.drawTargetMarker(enemy.position, 'ATTACK', '#ff857c', pulse);
    }
    if (feedback.objectiveId) {
      const objective = scene.observation.objectives.find((candidate) => candidate.id === feedback.objectiveId);
      if (objective) {
        ctx.beginPath();
        ctx.arc(objective.position.x, objective.position.y, (objective.radius + 12) * pulse, 0, Math.PI * 2);
        ctx.strokeStyle = feedback.kind === 'OBJECTIVE_DEFEND' ? '#7fe8b1' : '#ffcf70';
        ctx.lineWidth = 5;
        ctx.stroke();
        this.drawTargetMarker(
          objective.position,
          feedback.kind === 'OBJECTIVE_DEFEND' ? 'DEFEND' : 'CAPTURE',
          feedback.kind === 'OBJECTIVE_DEFEND' ? '#7fe8b1' : '#ffcf70',
          pulse,
        );
      }
    }
    ctx.restore();
  }

  private drawDirectionArrow(from: Readonly<Point>, to: Readonly<Point>, color: string): void {
    const ctx = this.context;
    const deltaX = to.x - from.x;
    const deltaY = to.y - from.y;
    const length = Math.hypot(deltaX, deltaY);
    if (length < 2) return;
    const unitX = deltaX / length;
    const unitY = deltaY / length;
    const start = { x: from.x + unitX * 36, y: from.y + unitY * 36 };
    const end = { x: to.x - unitX * 17, y: to.y - unitY * 17 };
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.setLineDash([10, 8]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(to.x, to.y);
    ctx.lineTo(end.x - unitY * 9, end.y + unitX * 9);
    ctx.lineTo(end.x + unitY * 9, end.y - unitX * 9);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  private drawTargetMarker(position: Readonly<Point>, label: string, color: string, pulse: number): void {
    const ctx = this.context;
    ctx.beginPath();
    ctx.arc(position.x, position.y, 25 * pulse, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = '900 11px Inter, sans-serif';
    ctx.fillStyle = '#071019';
    ctx.fillRect(position.x - 31, position.y + 31, 62, 18);
    ctx.fillStyle = color;
    ctx.fillText(label, position.x, position.y + 44);
    ctx.textAlign = 'left';
  }

  private drawMapCaption(scene: Readonly<G4PlaytestSceneView>): void {
    const ctx = this.context;
    ctx.textAlign = 'center';
    ctx.font = '800 18px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(247, 233, 195, 0.76)';
    ctx.fillText('MAP-01 · FRONTIER VILLAGE', 760, 895);
    ctx.font = '700 11px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(222, 223, 207, 0.58)';
    ctx.fillText(
      scene.snapshot.phase === 'PREPARATION'
        ? 'DEFAULT 3+3 GROUPS · TAP A CARD TO SWITCH GROUP'
        : 'SELECT GROUP OR SQUAD · TAP GROUND, ENEMY, OR OBJECTIVE',
      760,
      916,
    );
    ctx.textAlign = 'left';
  }

  private drawStatusPanel(scene: Readonly<G4PlaytestSceneView>): void {
    const ctx = this.context;
    ctx.fillStyle = '#101b26';
    this.roundRect(PANEL.x, PANEL.y, PANEL.width, PANEL.height, 11);
    ctx.fill();
    ctx.strokeStyle = 'rgba(139, 178, 194, 0.25)';
    ctx.stroke();

    let y = PANEL.y + 27;
    y = this.panelHeading('ATTACK HALF', y);
    this.panelPair('PRIMARY', shortRally(scene.snapshot.metrics.primaryRally), y, '#3ed0ff'); y += 25;
    this.panelPair('SECONDARY', shortRally(scene.snapshot.metrics.secondaryRally), y, '#a0eaff'); y += 25;
    this.panelPair('PHASE', scene.snapshot.phase, y, phaseColor(scene.snapshot.phase)); y += 25;
    const blueCp = scene.snapshot.runtime.control.commandPoints.BLUE;
    this.panelPair('COMMAND POINTS', `${formatNumber(blueCp.current)} / ${formatNumber(blueCp.max)}`, y, '#86eab2'); y += 34;

    y = this.panelHeading('PUBLIC OBJECTIVES', y);
    for (const objective of scene.observation.objectives) {
      const value = objective.contested
        ? `CONTEST ${Math.round(objective.captureProgress * 100)}%`
        : objective.captureProgress > 0
          ? `${objective.capturingFaction ?? ''} ${Math.round(objective.captureProgress * 100)}%`
          : objective.owner;
      const color = objective.contested ? '#ffd166' : objective.owner === 'BLUE' ? '#59caff' : '#ff8279';
      this.panelPair(objective.id, value, y, color);
      y += 23;
    }
    y += 9;

    if (scene.snapshot.phase === 'PREPARATION') {
      y = this.drawPreparationPanel(scene, y);
    } else {
      y = this.drawSelectionPanel(scene, y);
    }

    const messageY = PANEL.y + PANEL.height - 91;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
    this.roundRect(PANEL.x + 12, messageY, PANEL.width - 24, 48, 7);
    ctx.fill();
    ctx.font = '800 10px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillStyle = scene.lastMessage ? '#f4d58b' : '#7f93a4';
    this.wrapText(scene.lastMessage ?? defaultHint(scene), PANEL.x + 22, messageY + 19, PANEL.width - 44, 14, 2);

    ctx.font = '700 9px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#6f8391';
    const safety = scene.debugVisible
      ? 'DEBUG PANEL OPEN · NORMAL CANVAS STILL USES BLUE OBSERVATION'
      : 'ENEMY INTEL FILTERED · DEBUG OFF';
    ctx.fillText(safety, PANEL.x + 14, PANEL.y + PANEL.height - 16);
  }

  private drawPreparationPanel(scene: Readonly<G4PlaytestSceneView>, y: number): number {
    const assigned = scene.snapshot.deployments.filter((deployment) => deployment.rallyId !== null).length;
    y = this.panelHeading('BATTLE GROUPS', y);
    this.panelPair('ASSIGNED', `${assigned} / ${scene.snapshot.deployments.length}`, y, assigned === scene.snapshot.deployments.length ? '#79e2a8' : '#ffd166'); y += 24;
    this.panelPair('PRIMARY', `${scene.groups.PRIMARY.length} · ${shortRally(scene.snapshot.metrics.primaryRally)}`, y, '#55ceff'); y += 24;
    this.panelPair('SECONDARY', `${scene.groups.SECONDARY.length} · ${shortRally(scene.snapshot.metrics.secondaryRally)}`, y, '#d9adff'); y += 28;
    const unassigned = scene.snapshot.deployments.filter((entry) => entry.rallyId === null);
    ctxText(this.context, unassigned.length === 0 ? 'READY TO START' : `${unassigned.length} UNASSIGNED`, PANEL.x + 14, y, unassigned.length === 0 ? '#79e2a8' : '#ffbf6c', '800 10px Inter, sans-serif');
    return y + 17;
  }

  private drawSelectionPanel(scene: Readonly<G4PlaytestSceneView>, y: number): number {
    y = this.panelHeading('SELECTION', y);
    const selected = scene.observation.squads
      .filter((candidate) => candidate.faction === 'BLUE' && scene.selectedSquadIds.includes(candidate.squadId));
    if (selected.length === 0) {
      ctxText(this.context, 'CHOOSE ALL / PRIMARY / SECONDARY', PANEL.x + 14, y, '#8ca0ae', '800 10px Inter, sans-serif');
      y += 27;
    } else if (scene.selectionKind === 'SQUAD') {
      const squad = selected[0];
      this.panelPair('SQUAD', shortSquadId(squad.squadId), y, '#70d6ff'); y += 23;
      this.panelPair('ROLE', ROLE_LABELS[squad.role], y, '#70d6ff'); y += 23;
      this.panelPair('HEALTH', `${Math.ceil(squad.hp)} / ${squad.maxHp}`, y, healthColor(squad.hp / squad.maxHp)); y += 23;
      this.panelPair('ORDER', ORDER_LABELS[squad.order], y, '#f4d58b'); y += 27;
    } else {
      this.panelPair('PRESET', scene.activeSelectionPreset, y, '#ffe596'); y += 23;
      this.panelPair('LIVING SQUADS', `${selected.length}`, y, '#70d6ff'); y += 23;
      this.panelPair('GROUP MIX', summarizeRoles(selected), y, '#d9e8ee'); y += 27;
    }
    this.panelPair('LAST ORDER', scene.orderFeedback?.kind ?? '—', y, '#f4d58b'); y += 24;
    const visibleContacts = scene.observation.squads.filter((candidate) => candidate.faction === 'RED' && candidate.alive).length;
    this.panelPair('VISIBLE CONTACTS', `${visibleContacts}`, y, visibleContacts > 0 ? '#ff8c82' : '#7f93a4'); y += 24;
    return y;
  }

  private drawResultOverlay(scene: Readonly<G4PlaytestSceneView>): void {
    const result = scene.snapshot.result;
    if (!result) return;
    const ctx = this.context;
    ctx.fillStyle = 'rgba(4, 8, 12, 0.72)';
    ctx.fillRect(MAP_FRAME.x, MAP_FRAME.y, MAP_FRAME.width, MAP_FRAME.height);
    const card = { x: 250, y: 182, width: 500, height: 390 };
    ctx.fillStyle = '#142330';
    this.roundRect(card.x, card.y, card.width, card.height, 14);
    ctx.fill();
    ctx.strokeStyle = result.reason === 'CORE_SUCCESS' ? '#68e3b0' : '#f0bf64';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = '900 14px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#8ca3b1';
    ctx.fillText('ATTACK HALF RESULT', card.x + card.width / 2, card.y + 36);
    ctx.font = '900 32px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = result.reason === 'CORE_SUCCESS' ? '#7ce8b9' : '#f5c96f';
    ctx.fillText(result.reason.replace('_', ' '), card.x + card.width / 2, card.y + 79);
    ctx.font = '900 56px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillStyle = '#fff';
    ctx.fillText(`${result.attackerScore}`, card.x + card.width / 2, card.y + 146);
    ctx.font = '700 11px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#8ca3b1';
    ctx.fillText('ATTACKER SCORE', card.x + card.width / 2, card.y + 166);
    ctx.textAlign = 'left';
    const left = card.x + 42;
    const right = card.x + card.width - 42;
    this.resultPair('COMBAT TIME', `${result.elapsedCombatTime.toFixed(2)} s`, left, right, card.y + 208);
    this.resultPair('BLUE / RED LOSSES', `${result.attackerLosses} / ${result.defenderLosses}`, left, right, card.y + 238);
    this.resultPair('SECONDARIES', `${blueSecondaryCount(result)} / 3 BLUE`, left, right, card.y + 268);
    this.resultPair('COMMAND PROGRESS', `${Math.round(result.commandProgress * 100)}%`, left, right, card.y + 298);
    this.resultPair('REINFORCEMENTS', `${result.reinforcementCount}`, left, right, card.y + 328);
    ctx.textAlign = 'center';
    ctx.font = '800 10px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = result.timingProfile === 'RELEASE' || result.timingProfile === 'LEGACY_REFERENCE'
      ? '#75dfa8'
      : '#ffca70';
    ctx.fillText(resultProfileCaption(result.timingProfile), card.x + card.width / 2, card.y + 365);
    ctx.textAlign = 'left';
  }

  private resultPair(label: string, value: string, left: number, right: number, y: number): void {
    const ctx = this.context;
    ctx.font = '700 11px Inter, sans-serif';
    ctx.fillStyle = '#8ea2af';
    ctx.fillText(label, left, y);
    ctx.textAlign = 'right';
    ctx.font = '900 12px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillStyle = '#edf4f7';
    ctx.fillText(value, right, y);
    ctx.textAlign = 'left';
  }

  private panelHeading(label: string, y: number): number {
    const ctx = this.context;
    ctx.font = '900 10px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#698191';
    ctx.fillText(label, PANEL.x + 14, y);
    ctx.fillStyle = 'rgba(124, 159, 175, 0.16)';
    ctx.fillRect(PANEL.x + 14, y + 8, PANEL.width - 28, 1);
    return y + 27;
  }

  private panelPair(label: string, value: string, y: number, valueColor = '#e5edf1'): void {
    const ctx = this.context;
    ctx.font = '650 10px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#8296a4';
    ctx.fillText(label, PANEL.x + 14, y);
    ctx.textAlign = 'right';
    ctx.font = '850 10px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillStyle = valueColor;
    ctx.fillText(value, PANEL.x + PANEL.width - 14, y);
    ctx.textAlign = 'left';
  }

  private polygon(points: readonly Point[]): void {
    if (points.length === 0) return;
    const ctx = this.context;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let index = 1; index < points.length; index += 1) ctx.lineTo(points[index].x, points[index].y);
    ctx.closePath();
  }

  private boundsOf(points: readonly Point[]): Bounds {
    return points.reduce<Bounds>((bounds, point) => ({
      left: Math.min(bounds.left, point.x),
      top: Math.min(bounds.top, point.y),
      right: Math.max(bounds.right, point.x),
      bottom: Math.max(bounds.bottom, point.y),
    }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
  }

  private roundRect(x: number, y: number, width: number, height: number, radius: number): void {
    const ctx = this.context;
    const safeRadius = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + safeRadius, y);
    ctx.arcTo(x + width, y, x + width, y + height, safeRadius);
    ctx.arcTo(x + width, y + height, x, y + height, safeRadius);
    ctx.arcTo(x, y + height, x, y, safeRadius);
    ctx.arcTo(x, y, x + width, y, safeRadius);
    ctx.closePath();
  }

  private wrapText(
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    lineHeight: number,
    maxLines: number,
  ): void {
    const ctx = this.context;
    const words = text.split(/\s+/);
    let line = '';
    let lineIndex = 0;
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth || line.length === 0) {
        line = candidate;
        continue;
      }
      ctx.fillText(line, x, y + lineIndex * lineHeight);
      lineIndex += 1;
      line = word;
      if (lineIndex >= maxLines - 1) break;
    }
    if (lineIndex < maxLines && line) ctx.fillText(line, x, y + lineIndex * lineHeight);
  }
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const wholeSeconds = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10 + 1e-6);
  return `${minutes.toString().padStart(2, '0')}:${wholeSeconds.toString().padStart(2, '0')}.${tenths}`;
}

function shortRally(rallyId: RallyId): string {
  return rallyId.replace('_RALLY', '');
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? `${value}` : value.toFixed(1);
}

function phaseColor(phase: G4HalfSnapshot['phase']): string {
  if (phase === 'PREPARATION') return '#5cd5ff';
  if (phase === 'COMBAT') return '#ffcf72';
  return '#7ce8b9';
}

function healthColor(ratio: number): string {
  if (ratio > 0.6) return '#74e0a7';
  if (ratio > 0.3) return '#ffd166';
  return '#ff7d73';
}

function groupForSquad(scene: Readonly<G4PlaytestSceneView>, squadId: string): G42BattleGroup | null {
  if (scene.groups.PRIMARY.includes(squadId)) return 'PRIMARY';
  if (scene.groups.SECONDARY.includes(squadId)) return 'SECONDARY';
  return null;
}

function shortSquadId(squadId: string): string {
  return squadId.replace(/^blue-/, '').replace(/-/g, ' ').toUpperCase();
}

function summarizeRoles(squads: readonly Readonly<ObservedSquadView>[]): string {
  const counts = new Map<GameplayRole, number>();
  for (const squad of squads) counts.set(squad.role, (counts.get(squad.role) ?? 0) + 1);
  return [...counts].map(([role, count]) => `${count}${ROLE_GLYPHS[role]}`).join(' · ');
}

function blueSecondaryCount(result: NonNullable<G4HalfSnapshot['result']>): number {
  return [result.barracksOwner, result.workshopOwner, result.granaryOwner]
    .filter((owner) => owner === 'BLUE').length;
}

function defaultHint(scene: Readonly<G4PlaytestSceneView>): string {
  if (scene.qaRunning) return `QA RUNNING · ${scene.qaRoute ?? 'ROUTE'} · ${scene.qaMilestone ?? 'FULL'}`;
  if (scene.snapshot.phase === 'PREPARATION') return 'DEFAULT GROUPS ARE READY. START NOW OR TAP A CARD TO SWITCH GROUP.';
  if (scene.snapshot.phase === 'RESULT') return 'ATTACK HALF COMPLETE. USE RESTART FOR A CLEAN RUN.';
  if (scene.selectedSquadIds.length === 0) return 'SELECT ALL, PRIMARY, SECONDARY, OR ONE BLUE SQUAD.';
  return 'TAP GROUND TO MOVE, AN ENEMY TO ATTACK, OR AN OBJECTIVE TO CAPTURE / DEFEND.';
}

function resultProfileCaption(profile: G4HalfSnapshot['timing']['id']): string {
  if (profile === 'PLAYABILITY_TIMING_CANDIDATE_A') return 'PRODUCT TEST CANDIDATE A · MANUAL PLAYTEST';
  if (profile === 'LEGACY_REFERENCE') return 'LEGACY 30/420 · REFERENCE ONLY';
  if (profile === 'DEV_FAST_MATCH') return 'DEV FAST MATCH · NOT A PRODUCT RECORD';
  return 'RELEASE 30/420 · COMPATIBILITY REFERENCE';
}

function ctxText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  font: string,
): void {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
