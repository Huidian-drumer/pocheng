import type { Point, SquadOrderKind } from '../game/g1/types';
import type {
  FrontierVillageMapDefinition,
  FrontierVillageSnapshot,
  ObjectiveObservationView,
  ObjectiveState,
  ObservedSquadView,
} from '../game/g2/types';

export type G2EvidenceScenario =
  | 'OVERVIEW'
  | 'NORTH_WEST'
  | 'SECONDARY_CONTESTED'
  | 'COMMAND_CAPTURING'
  | 'ALT_EAST_SOUTH';

export interface G2DebugSceneView {
  readonly scenario: G2EvidenceScenario;
  readonly scenarioTitle: string;
  readonly scenarioNote: string;
  readonly paused: boolean;
  readonly map: Readonly<FrontierVillageMapDefinition>;
  readonly snapshot: Readonly<FrontierVillageSnapshot>;
  readonly observation: Readonly<ObjectiveObservationView>;
  readonly selectedSquadId: string | null;
  readonly commandMode: 'SELECT' | 'MOVE' | 'ATTACK';
  readonly lastResult: { accepted: boolean; reasonCode: string; appliedTick: number } | null;
}

interface Viewport {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const CANVAS_WIDTH = 1280;
const CANVAS_HEIGHT = 720;
const MAP_VIEW: Viewport = Object.freeze({
  x: 18,
  y: 72,
  width: 884,
  height: 636,
  scale: Math.min(884 / 1500, 636 / 1080),
});

const PANEL_X = 916;
const PANEL_WIDTH = 348;

const ROLE_GLYPHS: Record<ObservedSquadView['role'], string> = {
  infantry: 'I',
  spearman: 'S',
  archer: 'A',
  shield: 'D',
};

const ORDER_LABELS: Record<SquadOrderKind, string> = {
  IDLE: 'IDLE',
  MOVING: 'MOVE',
  ATTACKING: 'ATK',
  HOLDING: 'HOLD',
  RETREATING: 'RET',
  DEAD: 'DEAD',
};

const TREES: readonly Point[] = [
  { x: 105, y: 165 }, { x: 175, y: 255 }, { x: 270, y: 160 }, { x: 1130, y: 135 },
  { x: 1270, y: 180 }, { x: 1370, y: 285 }, { x: 1345, y: 735 }, { x: 1255, y: 875 },
  { x: 1110, y: 930 }, { x: 330, y: 930 }, { x: 165, y: 840 }, { x: 110, y: 700 },
  { x: 300, y: 350 }, { x: 1180, y: 575 }, { x: 330, y: 730 }, { x: 1070, y: 840 },
  { x: 455, y: 170 }, { x: 910, y: 155 }, { x: 1240, y: 370 }, { x: 230, y: 510 },
];

const SHRUBS: readonly Point[] = [
  { x: 355, y: 230 }, { x: 1080, y: 250 }, { x: 1160, y: 815 }, { x: 405, y: 875 },
  { x: 285, y: 765 }, { x: 1210, y: 690 }, { x: 530, y: 930 }, { x: 965, y: 945 },
];

export class G2DebugRenderer {
  private readonly context: CanvasRenderingContext2D;

  public constructor(private readonly canvas: HTMLCanvasElement) {
    this.canvas.width = CANVAS_WIDTH;
    this.canvas.height = CANVAS_HEIGHT;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('G2 debug Canvas 2D context is unavailable.');
    this.context = context;
  }

  public render(scene: Readonly<G2DebugSceneView>): void {
    const ctx = this.context;
    ctx.save();
    ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    this.drawCanvasBackground();
    this.drawHeader(scene);
    this.drawMap(scene);
    this.drawPanel(scene);
    ctx.restore();
  }

  public containsClientPoint(clientX: number, clientY: number): boolean {
    const local = this.clientToCanvas(clientX, clientY);
    return local.x >= MAP_VIEW.x
      && local.x <= MAP_VIEW.x + MAP_VIEW.width
      && local.y >= MAP_VIEW.y
      && local.y <= MAP_VIEW.y + MAP_VIEW.height;
  }

  public clientToWorld(clientX: number, clientY: number): Point {
    const local = this.clientToCanvas(clientX, clientY);
    return {
      x: (local.x - MAP_VIEW.x) / MAP_VIEW.scale,
      y: (local.y - MAP_VIEW.y) / MAP_VIEW.scale,
    };
  }

  private clientToCanvas(clientX: number, clientY: number): Point {
    const bounds = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - bounds.left) / Math.max(1, bounds.width)) * this.canvas.width,
      y: ((clientY - bounds.top) / Math.max(1, bounds.height)) * this.canvas.height,
    };
  }

  private drawCanvasBackground(): void {
    const ctx = this.context;
    const background = ctx.createLinearGradient(0, 0, 0, CANVAS_HEIGHT);
    background.addColorStop(0, '#111a25');
    background.addColorStop(1, '#090f16');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.strokeRect(0.5, 0.5, CANVAS_WIDTH - 1, CANVAS_HEIGHT - 1);
  }

  private drawHeader(scene: Readonly<G2DebugSceneView>): void {
    const ctx = this.context;
    ctx.fillStyle = '#172331';
    ctx.fillRect(0, 0, CANVAS_WIDTH, 58);
    ctx.fillStyle = '#5dd8ff';
    ctx.fillRect(0, 0, 7, 58);
    ctx.font = '700 14px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#71defd';
    ctx.fillText('G2 DEBUG PRESENTATION', 20, 22);
    ctx.font = '800 23px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#f4f8fb';
    ctx.fillText('MAP-01  FRONTIER VILLAGE', 20, 47);

    ctx.font = '700 16px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#f6d896';
    ctx.textAlign = 'center';
    ctx.fillText(scene.scenarioTitle, 622, 25);
    ctx.font = '12px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#9fb0bf';
    ctx.fillText(scene.scenarioNote, 622, 45);

    ctx.textAlign = 'right';
    ctx.font = '700 12px ui-monospace, Consolas, monospace';
    ctx.fillStyle = scene.paused ? '#f5c76a' : '#78e6ae';
    ctx.fillText(scene.paused ? 'PAUSED EVIDENCE STATE' : 'LIVE · FIXED STEP 50 ms', 1259, 22);
    ctx.fillStyle = '#aebbc8';
    ctx.fillText(`TICK ${scene.snapshot.tick.toString().padStart(5, '0')}  ·  ${scene.snapshot.halfStatus}`, 1259, 43);
    ctx.textAlign = 'left';
  }

  private drawMap(scene: Readonly<G2DebugSceneView>): void {
    const ctx = this.context;
    ctx.save();
    this.roundRect(MAP_VIEW.x, MAP_VIEW.y, MAP_VIEW.width, MAP_VIEW.height, 12);
    ctx.clip();
    ctx.fillStyle = '#17202a';
    ctx.fillRect(MAP_VIEW.x, MAP_VIEW.y, MAP_VIEW.width, MAP_VIEW.height);

    ctx.translate(MAP_VIEW.x, MAP_VIEW.y);
    ctx.scale(MAP_VIEW.scale, MAP_VIEW.scale);
    this.drawTerrain(scene.map);
    this.drawRoadNetwork();
    this.drawVillageBoundary(scene.map);
    this.drawMapProps(scene.map);
    this.drawRallies(scene);
    this.drawObjectives(scene);
    this.drawSquads(scene);
    ctx.restore();

    ctx.strokeStyle = 'rgba(143,178,191,0.34)';
    ctx.lineWidth = 1;
    this.roundRect(MAP_VIEW.x + 0.5, MAP_VIEW.y + 0.5, MAP_VIEW.width - 1, MAP_VIEW.height - 1, 12);
    ctx.stroke();
  }

  private drawTerrain(map: Readonly<FrontierVillageMapDefinition>): void {
    const ctx = this.context;
    ctx.fillStyle = '#31513e';
    this.polygon(map.groundNavigation.playableArea);
    ctx.fill();

    const wash = ctx.createRadialGradient(735, 520, 80, 735, 520, 700);
    wash.addColorStop(0, 'rgba(126,145,87,0.46)');
    wash.addColorStop(0.62, 'rgba(86,117,67,0.22)');
    wash.addColorStop(1, 'rgba(18,49,44,0.34)');
    ctx.fillStyle = wash;
    this.polygon(map.groundNavigation.playableArea);
    ctx.fill();

    ctx.strokeStyle = 'rgba(184,209,151,0.28)';
    ctx.lineWidth = 5;
    this.polygon(map.groundNavigation.playableArea);
    ctx.stroke();

    for (const tree of TREES) this.drawTree(tree.x, tree.y, 1);
    for (const shrub of SHRUBS) this.drawTree(shrub.x, shrub.y, 0.6);
  }

  private drawRoadNetwork(): void {
    const ctx = this.context;
    const roads: readonly [Point, Point, Point][] = [
      [{ x: 500, y: 85 }, { x: 540, y: 245 }, { x: 640, y: 320 }],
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
    ];
    ctx.lineCap = 'round';
    for (const [from, control, to] of roads) {
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.quadraticCurveTo(control.x, control.y, to.x, to.y);
      ctx.strokeStyle = 'rgba(46,42,31,0.24)';
      ctx.lineWidth = 34;
      ctx.stroke();
      ctx.strokeStyle = '#a99468';
      ctx.lineWidth = 26;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(223,207,151,0.24)';
      ctx.lineWidth = 5;
      ctx.setLineDash([18, 20]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  private drawVillageBoundary(map: Readonly<FrontierVillageMapDefinition>): void {
    const ctx = this.context;
    ctx.fillStyle = 'rgba(188,158,100,0.10)';
    this.polygon(map.villageDefenseArea);
    ctx.fill();
    ctx.strokeStyle = 'rgba(91,57,31,0.58)';
    ctx.lineWidth = 9;
    ctx.setLineDash([22, 10]);
    this.polygon(map.villageDefenseArea);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(231,188,110,0.38)';
    ctx.lineWidth = 2;
    this.polygon(map.villageDefenseArea);
    ctx.stroke();
  }

  private drawMapProps(map: Readonly<FrontierVillageMapDefinition>): void {
    for (const obstacle of map.groundNavigation.obstacles) {
      const bounds = this.boundsOf(obstacle.points);
      if (obstacle.id.includes('palisade')) {
        this.drawPalisade(bounds);
      } else {
        this.drawWoodBuilding(bounds, obstacle.id);
      }
    }

    const ctx = this.context;
    ctx.font = '700 21px Inter, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(246,232,188,0.82)';
    ctx.fillText('CENTRAL FORTIFIED VILLAGE', 755, 875);
    ctx.font = '13px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(233,219,180,0.67)';
    ctx.fillText('wood palisade · courtyards · cross-village routes', 755, 898);
    ctx.textAlign = 'left';
  }

  private drawPalisade(bounds: Bounds): void {
    const ctx = this.context;
    ctx.fillStyle = 'rgba(34,25,20,0.28)';
    ctx.fillRect(bounds.left + 5, bounds.top + 6, bounds.right - bounds.left, bounds.bottom - bounds.top);
    ctx.fillStyle = '#704b2b';
    ctx.fillRect(bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
    ctx.strokeStyle = '#c28b4e';
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 7]);
    ctx.strokeRect(bounds.left + 1.5, bounds.top + 1.5, bounds.right - bounds.left - 3, bounds.bottom - bounds.top - 3);
    ctx.setLineDash([]);
  }

  private drawWoodBuilding(bounds: Bounds, id: string): void {
    const ctx = this.context;
    const width = bounds.right - bounds.left;
    const height = bounds.bottom - bounds.top;
    ctx.fillStyle = 'rgba(20,18,14,0.30)';
    ctx.fillRect(bounds.left + 8, bounds.top + 9, width, height);
    ctx.fillStyle = '#6e4a2d';
    ctx.fillRect(bounds.left, bounds.top, width, height);
    ctx.fillStyle = id.includes('granary') ? '#bb7541' : id.includes('command') ? '#a45738' : '#8b5934';
    ctx.beginPath();
    ctx.moveTo(bounds.left - 6, bounds.top + height * 0.18);
    ctx.lineTo(bounds.left + width * 0.5, bounds.top - 10);
    ctx.lineTo(bounds.right + 6, bounds.top + height * 0.18);
    ctx.lineTo(bounds.right - 2, bounds.bottom - 5);
    ctx.lineTo(bounds.left + 2, bounds.bottom - 5);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#e5b06f';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(64,34,23,0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(bounds.left + width * 0.5, bounds.top - 8);
    ctx.lineTo(bounds.left + width * 0.5, bounds.bottom - 7);
    ctx.stroke();
  }

  private drawTree(x: number, y: number, size: number): void {
    const ctx = this.context;
    ctx.fillStyle = 'rgba(8,24,20,0.26)';
    ctx.beginPath();
    ctx.ellipse(x + 8 * size, y + 10 * size, 25 * size, 14 * size, 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1c4b38';
    ctx.beginPath();
    ctx.moveTo(x, y - 28 * size);
    ctx.lineTo(x - 21 * size, y + 18 * size);
    ctx.lineTo(x + 21 * size, y + 18 * size);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#2f6d49';
    ctx.beginPath();
    ctx.moveTo(x - 2 * size, y - 21 * size);
    ctx.lineTo(x - 15 * size, y + 8 * size);
    ctx.lineTo(x + 12 * size, y + 8 * size);
    ctx.closePath();
    ctx.fill();
  }

  private drawRallies(scene: Readonly<G2DebugSceneView>): void {
    const ctx = this.context;
    for (const runtime of scene.snapshot.rallies) {
      const rally = scene.map.rallies[runtime.id];
      const zone = rally.deploymentZone;
      const primary = runtime.identity === 'PRIMARY_RALLY';
      const secondary = runtime.identity === 'SECONDARY_RALLY';
      const color = primary ? '#31d8ff' : secondary ? '#8be2ff' : '#7d8992';

      ctx.beginPath();
      ctx.arc(zone.center.x, zone.center.y, zone.radius, 0, Math.PI * 2);
      ctx.fillStyle = runtime.active ? 'rgba(33,178,223,0.18)' : 'rgba(73,83,91,0.14)';
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = primary ? 7 : 4;
      if (!primary) ctx.setLineDash(secondary ? [14, 8] : [6, 10]);
      ctx.stroke();
      ctx.setLineDash([]);

      if (!runtime.active) {
        ctx.strokeStyle = 'rgba(145,156,164,0.55)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(zone.center.x - 24, zone.center.y - 24);
        ctx.lineTo(zone.center.x + 24, zone.center.y + 24);
        ctx.moveTo(zone.center.x + 24, zone.center.y - 24);
        ctx.lineTo(zone.center.x - 24, zone.center.y + 24);
        ctx.stroke();
      }

      ctx.textAlign = 'center';
      ctx.fillStyle = '#f5fbff';
      ctx.font = '900 22px Inter, sans-serif';
      ctx.fillText(`${runtime.id.replace('_RALLY', '')} RALLY`, zone.center.x, zone.center.y - zone.radius + 24);
      ctx.font = '800 15px Inter, sans-serif';
      ctx.fillStyle = color;
      const identity = primary ? 'PRIMARY' : secondary ? 'SECONDARY' : 'INACTIVE';
      ctx.fillText(identity, zone.center.x, zone.center.y + zone.radius + 24);
      ctx.font = '700 12px Inter, sans-serif';
      ctx.fillStyle = 'rgba(242,248,251,0.78)';
      ctx.fillText('DEPLOYMENT', zone.center.x, zone.center.y + zone.radius + 41);
    }
    ctx.textAlign = 'left';
  }

  private drawObjectives(scene: Readonly<G2DebugSceneView>): void {
    for (const publicObjective of scene.observation.objectives) {
      const state = scene.snapshot.objectives.find((candidate) => candidate.id === publicObjective.id);
      if (!state) continue;
      this.drawObjective(publicObjective.position, publicObjective.radius, state);
    }
  }

  private drawObjective(position: Point, radius: number, state: Readonly<ObjectiveState>): void {
    const ctx = this.context;
    const ownerColor = state.owner === 'BLUE' ? '#4bbdff' : '#ff6c62';
    const statusColor = state.contested ? '#ffd166' : state.status === 'CAPTURING' ? '#72f0d0' : ownerColor;
    ctx.beginPath();
    ctx.arc(position.x, position.y, radius + 9, 0, Math.PI * 2);
    ctx.fillStyle = state.contested ? 'rgba(255,190,62,0.24)' : 'rgba(11,17,23,0.52)';
    ctx.fill();
    ctx.strokeStyle = statusColor;
    ctx.lineWidth = state.kind === 'PRIMARY' ? 8 : 6;
    ctx.stroke();

    if (state.captureProgress > 0) {
      ctx.beginPath();
      ctx.arc(position.x, position.y, radius + 17, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * state.captureProgress);
      ctx.strokeStyle = state.contested ? '#ffd166' : '#64f1cf';
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    ctx.textAlign = 'center';
    ctx.fillStyle = '#f6fbfe';
    ctx.font = state.kind === 'PRIMARY' ? '900 18px Inter, sans-serif' : '800 15px Inter, sans-serif';
    ctx.fillText(state.id, position.x, position.y + 5);
    ctx.font = '800 12px Inter, sans-serif';
    ctx.fillStyle = statusColor;
    const suffix = state.contested
      ? `CONTESTED ${(state.captureProgress * 100).toFixed(0)}%`
      : state.captureProgress > 0
        ? `CAPTURING ${(state.captureProgress * 100).toFixed(0)}%`
        : `${state.owner} CONTROL`;
    ctx.fillText(suffix, position.x, position.y + radius + 27);
    ctx.textAlign = 'left';
  }

  private drawSquads(scene: Readonly<G2DebugSceneView>): void {
    const ctx = this.context;
    for (const squad of scene.observation.squads) {
      if (!squad.alive) continue;
      const selected = squad.squadId === scene.selectedSquadId;
      const color = squad.faction === 'BLUE' ? '#42b8ff' : '#ff655d';
      const dark = squad.faction === 'BLUE' ? '#0a527c' : '#842f2c';

      if (squad.path.length > 0 && squad.faction === scene.observation.observerFaction) {
        ctx.strokeStyle = `${color}88`;
        ctx.lineWidth = 4;
        ctx.setLineDash([10, 10]);
        ctx.beginPath();
        ctx.moveTo(squad.position.x, squad.position.y);
        for (const waypoint of squad.path) ctx.lineTo(waypoint.x, waypoint.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.fillStyle = 'rgba(4,10,15,0.38)';
      ctx.beginPath();
      ctx.ellipse(squad.position.x + 5, squad.position.y + 10, 25, 13, 0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(squad.position.x, squad.position.y, 22, 0, Math.PI * 2);
      ctx.fillStyle = dark;
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = selected ? 7 : 4;
      ctx.stroke();
      if (selected) {
        ctx.beginPath();
        ctx.arc(squad.position.x, squad.position.y, 31, 0, Math.PI * 2);
        ctx.strokeStyle = '#fff1a8';
        ctx.lineWidth = 4;
        ctx.stroke();
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff';
      ctx.font = '900 18px Inter, sans-serif';
      ctx.fillText(ROLE_GLYPHS[squad.role], squad.position.x, squad.position.y + 1);

      ctx.fillStyle = '#101820';
      ctx.fillRect(squad.position.x - 25, squad.position.y - 33, 50, 6);
      ctx.fillStyle = color;
      ctx.fillRect(squad.position.x - 25, squad.position.y - 33, 50 * (squad.hp / squad.maxHp), 6);
      ctx.font = '800 10px Inter, sans-serif';
      ctx.fillStyle = '#f8fbfd';
      ctx.fillText(ORDER_LABELS[squad.order], squad.position.x, squad.position.y + 34);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    }
  }

  private drawPanel(scene: Readonly<G2DebugSceneView>): void {
    const ctx = this.context;
    ctx.fillStyle = '#121c27';
    this.roundRect(PANEL_X, 72, PANEL_WIDTH, 636, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(130,166,181,0.25)';
    ctx.stroke();

    let y = 98;
    y = this.panelHeading('HALF CONFIGURATION', y);
    const primary = scene.snapshot.config.primaryRally.replace('_RALLY', '');
    const secondary = scene.snapshot.config.secondaryRally.replace('_RALLY', '');
    this.panelPair('PLAYER / AI', 'BLUE  /  RED', y); y += 31;
    this.panelPair('PRIMARY RALLY', primary, y, '#43d9ff'); y += 31;
    this.panelPair('SECONDARY RALLY', secondary, y, '#99e7ff'); y += 31;
    this.panelPair('PAIR POLICY', scene.snapshot.pairPolicy === 'ADJACENT_APPROVED' ? 'ADJACENT · APPROVED' : 'OPPOSITE · DEFERRED', y); y += 41;

    y = this.panelHeading('PUBLIC OBJECTIVES', y);
    for (const objective of scene.snapshot.objectives) {
      const ownerColor = objective.owner === 'BLUE' ? '#56c3ff' : '#ff766d';
      const value = objective.contested
        ? `CONTESTED · ${(objective.captureProgress * 100).toFixed(0)}%`
        : objective.captureProgress > 0
          ? `${objective.capturingFaction ?? '—'} CAPTURE · ${(objective.captureProgress * 100).toFixed(0)}%`
          : `${objective.owner} CONTROL`;
      this.panelPair(objective.id, value, y, objective.contested ? '#ffd166' : ownerColor);
      y += 28;
    }
    y += 12;

    y = this.panelHeading('DEFENDER MODIFIERS', y);
    const modifiers = scene.snapshot.modifiers;
    this.panelPair('BARRACKS', `REINFORCE CP ${modifiers.reinforcementCpCostDelta > 0 ? '+' : ''}${modifiers.reinforcementCpCostDelta}`, y); y += 27;
    this.panelPair('WORKSHOP', `CP REGEN ×${modifiers.cpRegenMultiplier.toFixed(2)}`, y); y += 27;
    this.panelPair('GRANARY', `COOLDOWN ×${modifiers.reinforcementCooldownMultiplier.toFixed(2)}`, y); y += 38;

    y = this.panelHeading('OBSERVATION / CONTROL', y);
    const ownVisible = scene.observation.squads.filter((squad) => squad.faction === 'BLUE').length;
    const enemiesVisible = scene.observation.squads.filter((squad) => squad.faction === 'RED').length;
    this.panelPair('BLUE / RED VISIBLE', `${ownVisible} / ${enemiesVisible}`, y); y += 27;
    this.panelPair('HIDDEN ENEMY INTEL', 'FILTERED · NO COUNT LEAK', y); y += 27;
    this.panelPair('MODE / SELECTED', `${scene.commandMode} · ${this.shortSquad(scene.selectedSquadId)}`, y); y += 31;

    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    this.roundRect(PANEL_X + 14, y, PANEL_WIDTH - 28, 48, 7);
    ctx.fill();
    ctx.font = '700 11px ui-monospace, Consolas, monospace';
    ctx.fillStyle = scene.lastResult?.accepted ? '#75e4ab' : scene.lastResult ? '#ff8e86' : '#7f93a4';
    ctx.fillText(
      scene.lastResult
        ? `${scene.lastResult.reasonCode} · T${scene.lastResult.appliedTick}`
        : 'READY · SELECT A BLUE SQUAD',
      PANEL_X + 26,
      y + 22,
    );
    ctx.fillStyle = '#8092a1';
    ctx.font = '10px Inter, sans-serif';
    ctx.fillText('OBJECTIVES ARE PUBLIC · ENEMY SQUADS OBEY VISION', PANEL_X + 26, y + 39);

    ctx.fillStyle = '#718391';
    ctx.font = '700 10px Inter, sans-serif';
    ctx.fillText('NO AI · NO SIEGE · G3 NOT STARTED', PANEL_X + 17, 690);
  }

  private panelHeading(label: string, y: number): number {
    const ctx = this.context;
    ctx.fillStyle = '#6d8495';
    ctx.font = '800 11px Inter, sans-serif';
    ctx.fillText(label, PANEL_X + 17, y);
    ctx.fillStyle = 'rgba(118,151,168,0.16)';
    ctx.fillRect(PANEL_X + 17, y + 8, PANEL_WIDTH - 34, 1);
    return y + 28;
  }

  private panelPair(label: string, value: string, y: number, valueColor = '#e7edf1'): void {
    const ctx = this.context;
    ctx.font = '600 11px Inter, sans-serif';
    ctx.fillStyle = '#8295a4';
    ctx.fillText(label, PANEL_X + 17, y);
    ctx.textAlign = 'right';
    ctx.font = '800 11px ui-monospace, Consolas, monospace';
    ctx.fillStyle = valueColor;
    ctx.fillText(value, PANEL_X + PANEL_WIDTH - 17, y);
    ctx.textAlign = 'left';
  }

  private shortSquad(id: string | null): string {
    if (!id) return 'NONE';
    return id.replace('blue-', '').replace('-primary', '').replace('-secondary', '').toUpperCase();
  }

  private polygon(points: readonly Point[]): void {
    const ctx = this.context;
    if (points.length === 0) return;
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
    const safeRadius = Math.min(radius, Math.abs(width) / 2, Math.abs(height) / 2);
    ctx.beginPath();
    ctx.moveTo(x + safeRadius, y);
    ctx.arcTo(x + width, y, x + width, y + height, safeRadius);
    ctx.arcTo(x + width, y + height, x, y + height, safeRadius);
    ctx.arcTo(x, y + height, x, y, safeRadius);
    ctx.arcTo(x, y, x + width, y, safeRadius);
    ctx.closePath();
  }
}
