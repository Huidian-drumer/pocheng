import type { Point } from '../game/g1/types';
import { FRONTIER_VILLAGE_MAP } from '../game/g2/FrontierVillageMap';
import type {
  FrontierVillageSnapshot,
  ObjectiveObservationView,
} from '../game/g2/types';
import type {
  DefenseAIObservationView,
  G3CommandResult,
  G3DebugView,
  G3DefenseScenarioDescriptor,
} from '../game/g3/types';
import { G2DebugRenderer, type G2DebugSceneView } from '../g2-debug/G2DebugRenderer';

export type G3EvidenceScenario = G3DefenseScenarioDescriptor['id'];

export interface G3DebugSceneView {
  readonly scenario: G3EvidenceScenario;
  readonly scenarioTitle: string;
  readonly scenarioNote: string;
  readonly paused: boolean;
  readonly snapshot: Readonly<FrontierVillageSnapshot>;
  readonly presentationObservation: Readonly<ObjectiveObservationView>;
  readonly aiObservation: Readonly<DefenseAIObservationView>;
  readonly aiDebug: Readonly<G3DebugView>;
  readonly selectedSquadId: string | null;
  readonly commandMode: 'SELECT' | 'MOVE' | 'ATTACK';
  readonly lastResult: Pick<G3CommandResult, 'accepted' | 'reasonCode' | 'appliedTick'> | null;
}

const MAP_X = 18;
const MAP_Y = 72;
const MAP_WIDTH = 884;
const MAP_HEIGHT = 636;
const WORLD_WIDTH = 1500;
const WORLD_HEIGHT = 1080;
const MAP_SCALE = Math.min(MAP_WIDTH / WORLD_WIDTH, MAP_HEIGHT / WORLD_HEIGHT);
const PANEL_X = 916;
const PANEL_WIDTH = 348;

/**
 * G3 deliberately reuses the frozen G2 map drawing. This layer adds only AI
 * evidence: legal observation, assignments, threats, reserve/supply and trace.
 */
export class G3DebugRenderer {
  private readonly base: G2DebugRenderer;
  private readonly context: CanvasRenderingContext2D;

  public constructor(private readonly canvas: HTMLCanvasElement) {
    this.canvas.width = 1280;
    this.canvas.height = 720;
    this.base = new G2DebugRenderer(canvas);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('G3 debug Canvas 2D context is unavailable.');
    this.context = context;
  }

  public containsClientPoint(clientX: number, clientY: number): boolean {
    return this.base.containsClientPoint(clientX, clientY);
  }

  public clientToWorld(clientX: number, clientY: number): Point {
    return this.base.clientToWorld(clientX, clientY);
  }

  public render(scene: Readonly<G3DebugSceneView>): void {
    const baseScene: G2DebugSceneView = {
      scenario: 'OVERVIEW',
      scenarioTitle: scene.scenarioTitle,
      scenarioNote: scene.scenarioNote,
      paused: scene.paused,
      map: FRONTIER_VILLAGE_MAP,
      snapshot: scene.snapshot,
      observation: scene.presentationObservation,
      selectedSquadId: scene.selectedSquadId,
      commandMode: scene.commandMode,
      lastResult: scene.lastResult,
    };
    this.base.render(baseScene);
    this.drawAIWorldOverlay(scene);
    this.drawHeader(scene);
    this.drawPanel(scene);
  }

  private drawAIWorldOverlay(scene: Readonly<G3DebugSceneView>): void {
    const ctx = this.context;
    ctx.save();
    ctx.beginPath();
    ctx.rect(MAP_X, MAP_Y, MAP_WIDTH, MAP_HEIGHT);
    ctx.clip();
    ctx.translate(MAP_X, MAP_Y);
    ctx.scale(MAP_SCALE, MAP_SCALE);

    const supply = scene.aiDebug.resources;
    const fixtureSupply = { center: { x: 930, y: 625 }, radius: 24 };
    ctx.beginPath();
    ctx.arc(fixtureSupply.center.x, fixtureSupply.center.y, fixtureSupply.radius, 0, Math.PI * 2);
    ctx.fillStyle = supply.supplyAreaSafe ? 'rgba(101,232,167,0.22)' : 'rgba(255,104,91,0.28)';
    ctx.fill();
    ctx.strokeStyle = supply.supplyAreaSafe ? '#69e6a9' : '#ff695f';
    ctx.lineWidth = 4;
    ctx.setLineDash([7, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '800 12px Inter, sans-serif';
    ctx.fillStyle = '#eafff3';
    ctx.textAlign = 'center';
    ctx.fillText('SUPPLY', fixtureSupply.center.x, fixtureSupply.center.y - 33);

    const reserve = { x: 840, y: 625 };
    ctx.save();
    ctx.translate(reserve.x, reserve.y);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = 'rgba(248,211,107,0.20)';
    ctx.fillRect(-17, -17, 34, 34);
    ctx.strokeStyle = '#f7d36b';
    ctx.lineWidth = 4;
    ctx.strokeRect(-17, -17, 34, 34);
    ctx.restore();
    ctx.fillStyle = '#fff1b9';
    ctx.fillText('RESERVE', reserve.x, reserve.y + 41);

    const observedIds = new Set(scene.aiObservation.visibleEnemies.map((squad) => squad.squadId));
    for (const squad of scene.snapshot.control.squads) {
      if (!squad.alive || squad.faction !== 'BLUE' || !observedIds.has(squad.squadId)) continue;
      ctx.beginPath();
      ctx.arc(squad.position.x, squad.position.y, 34, 0, Math.PI * 2);
      ctx.strokeStyle = '#fff18a';
      ctx.lineWidth = 5;
      ctx.setLineDash([7, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    for (const assignment of scene.aiDebug.assignments) {
      const squad = scene.snapshot.control.squads.find((candidate) => candidate.squadId === assignment.squadId);
      if (!squad?.alive) continue;
      const active = assignment.kind !== 'GARRISON' && assignment.kind !== 'RESERVE';
      ctx.beginPath();
      ctx.moveTo(squad.position.x, squad.position.y);
      ctx.lineTo(assignment.targetPosition.x, assignment.targetPosition.y);
      ctx.strokeStyle = active ? 'rgba(255,211,101,0.84)' : 'rgba(255,126,112,0.33)';
      ctx.lineWidth = active ? 5 : 2;
      ctx.setLineDash(active ? [13, 8] : [5, 9]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (active) {
        ctx.beginPath();
        ctx.arc(assignment.targetPosition.x, assignment.targetPosition.y, 10, 0, Math.PI * 2);
        ctx.fillStyle = '#ffd36b';
        ctx.fill();
      }
    }

    for (const threat of scene.aiDebug.threats) {
      const objective = FRONTIER_VILLAGE_MAP.objectives[threat.objectiveId];
      if (threat.breakdown.total <= 0 && !threat.commandCritical) continue;
      const label = threat.commandCritical
        ? `CRITICAL ${threat.breakdown.total.toFixed(0)}`
        : `THREAT ${threat.breakdown.total.toFixed(0)}`;
      ctx.font = '900 13px ui-monospace, Consolas, monospace';
      ctx.fillStyle = threat.commandCritical ? '#ff5f54' : '#ffd56f';
      ctx.fillText(label, objective.position.x, objective.position.y - objective.radius - 20);
    }
    ctx.textAlign = 'left';
    ctx.font = '800 16px ui-monospace, Consolas, monospace';
    ctx.fillStyle = 'rgba(244,249,251,0.78)';
    ctx.fillText('DEBUG FULL-STATE VIEW · YELLOW DASH = BLUE LEGALLY OBSERVED BY RED AI', 38, 1045);
    ctx.textAlign = 'left';
    ctx.restore();
  }

  private drawHeader(scene: Readonly<G3DebugSceneView>): void {
    const ctx = this.context;
    ctx.fillStyle = '#172331';
    ctx.fillRect(0, 0, 1280, 58);
    ctx.fillStyle = '#ff7065';
    ctx.fillRect(0, 0, 7, 58);
    ctx.font = '700 14px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#ff8d83';
    ctx.fillText('G3 AI DEFENSE V0 · LIVE SIMULATION', 20, 22);
    ctx.font = '800 23px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#f4f8fb';
    ctx.fillText('MAP-01  FRONTIER VILLAGE', 20, 47);

    ctx.textAlign = 'center';
    ctx.font = '800 16px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#f6d896';
    ctx.fillText(scene.scenarioTitle, 622, 25);
    ctx.font = '12px Inter, "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#9fb0bf';
    ctx.fillText(scene.scenarioNote, 622, 45);

    ctx.textAlign = 'right';
    ctx.font = '700 12px ui-monospace, Consolas, monospace';
    ctx.fillStyle = scene.paused ? '#f5c76a' : '#78e6ae';
    ctx.fillText(scene.paused ? 'PAUSED EVIDENCE STATE' : 'LIVE · FIXED STEP 50 ms', 1259, 22);
    ctx.fillStyle = '#aebbc8';
    ctx.fillText(`TICK ${scene.snapshot.tick.toString().padStart(5, '0')} · ${scene.snapshot.halfStatus}`, 1259, 43);
    ctx.textAlign = 'left';
  }

  private drawPanel(scene: Readonly<G3DebugSceneView>): void {
    const ctx = this.context;
    ctx.fillStyle = '#111b25';
    this.roundRect(PANEL_X, 72, PANEL_WIDTH, 636, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,126,112,0.28)';
    ctx.stroke();

    let y = 98;
    y = this.heading('SCENARIO / FORMAL CONFIG', y);
    this.pair('SCENARIO', scene.scenario, y, '#ffd36b'); y += 25;
    this.pair('PRIMARY / SECONDARY', `${shortRally(scene.snapshot.config.primaryRally)} / ${shortRally(scene.snapshot.config.secondaryRally)}`, y); y += 25;
    this.pair('BLUE MANUAL MODE', `${scene.commandMode} · ${shortId(scene.selectedSquadId)}`, y, '#73d5ff'); y += 33;

    y = this.heading('LEGAL AI OBSERVATION', y);
    this.pair('VISIBLE BLUE', `${scene.aiObservation.visibleEnemies.length} / 6`, y, '#fff18a'); y += 24;
    this.pair('OWN RED ALIVE', `${scene.aiObservation.ownSquads.filter((squad) => squad.alive).length}`, y, '#ff887e'); y += 24;
    this.pair('DECISION', scene.aiDebug.lastDecision?.priority ?? 'PENDING', y, scene.aiDebug.commandCritical ? '#ff665d' : '#e8edf1'); y += 24;
    const commandThreat = scene.aiDebug.threats.find((threat) => threat.objectiveId === 'COMMAND');
    const emergency = Boolean(commandThreat?.commandCritical && commandThreat.captureProgress >= 0.5);
    this.pair('COMMAND CRITICAL', scene.aiDebug.commandCritical ? (emergency ? 'YES · EMERGENCY' : 'YES') : 'NO', y, scene.aiDebug.commandCritical ? '#ff665d' : '#77e5ad'); y += 32;

    y = this.heading('OBJECTIVE THREAT', y);
    for (const threat of scene.aiDebug.threats) {
      const value = `${threat.breakdown.total.toFixed(0).padStart(3, ' ')} · ${threat.breakdown.visibleEnemyCount} vis · ${(threat.captureProgress * 100).toFixed(0)}%`;
      this.pair(threat.objectiveId, value, y, threat.commandCritical ? '#ff665d' : threat.breakdown.total > 0 ? '#ffd36b' : '#8ea0ae');
      y += 23;
    }
    y += 7;

    y = this.heading('DEFENDER RESOURCES', y);
    const resource = scene.aiDebug.resources;
    this.pair('COMMAND POINTS', `${resource.commandPoints.toFixed(2)} / ${resource.commandPointMaximum}`, y, '#7edfb2'); y += 23;
    const pool = resource.reinforcementPool;
    this.pair('POOL I/S/A/D', `${pool.infantry}/${pool.spearman}/${pool.archer}/${pool.shield}`, y); y += 23;
    this.pair('COOLDOWN', `${resource.reinforcementCooldownRemainingSeconds.toFixed(1)} s`, y); y += 23;
    this.pair('SUPPLY AREA', resource.supplyAreaSafe ? 'SAFE' : 'UNSAFE', y, resource.supplyAreaSafe ? '#77e5ad' : '#ff665d'); y += 32;

    y = this.heading('ASSIGNMENTS / TRACE', y);
    const grouped = new Map<string, number>();
    for (const assignment of scene.aiDebug.assignments) grouped.set(assignment.kind, (grouped.get(assignment.kind) ?? 0) + 1);
    const assignmentText = [...grouped].map(([kind, count]) => `${kind}:${count}`).join(' · ') || 'PENDING';
    ctx.font = '700 10px ui-monospace, Consolas, monospace';
    ctx.fillStyle = '#e6edf1';
    this.wrapText(assignmentText, PANEL_X + 17, y, PANEL_WIDTH - 34, 14, 2);
    y += 34;
    for (const event of scene.aiDebug.recentTrace.slice(-3)) {
      ctx.fillStyle = event.kind === 'PURSUIT_ENDED' || event.kind === 'REINFORCEMENT_SPAWNED' ? '#ffd36b' : '#91a4b3';
      ctx.font = '700 9px ui-monospace, Consolas, monospace';
      const message = `T${event.tick} ${event.kind.replace('GAMEPLAY_', '')}`;
      ctx.fillText(message.slice(0, 48), PANEL_X + 17, y);
      y += 15;
    }

    ctx.fillStyle = scene.lastResult?.accepted ? '#75e4ab' : scene.lastResult ? '#ff8e86' : '#788b99';
    ctx.font = '700 10px ui-monospace, Consolas, monospace';
    ctx.fillText(scene.lastResult ? `${scene.lastResult.reasonCode} · T${scene.lastResult.appliedTick}` : 'READY · BLUE MANUAL CONTROL', PANEL_X + 17, 690);
  }

  private heading(label: string, y: number): number {
    const ctx = this.context;
    ctx.fillStyle = '#738999';
    ctx.font = '800 10px Inter, sans-serif';
    ctx.fillText(label, PANEL_X + 17, y);
    ctx.fillStyle = 'rgba(137,169,184,0.17)';
    ctx.fillRect(PANEL_X + 17, y + 7, PANEL_WIDTH - 34, 1);
    return y + 25;
  }

  private pair(label: string, value: string, y: number, color = '#e7edf1'): void {
    const ctx = this.context;
    ctx.font = '600 10px Inter, sans-serif';
    ctx.fillStyle = '#8397a5';
    ctx.fillText(label, PANEL_X + 17, y);
    ctx.textAlign = 'right';
    ctx.font = '800 10px ui-monospace, Consolas, monospace';
    ctx.fillStyle = color;
    ctx.fillText(value, PANEL_X + PANEL_WIDTH - 17, y);
    ctx.textAlign = 'left';
  }

  private wrapText(text: string, x: number, y: number, width: number, lineHeight: number, maxLines: number): void {
    const words = text.split(' ');
    let line = '';
    let lineIndex = 0;
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (this.context.measureText(candidate).width <= width) {
        line = candidate;
        continue;
      }
      this.context.fillText(line, x, y + lineIndex * lineHeight);
      lineIndex += 1;
      if (lineIndex >= maxLines) return;
      line = word;
    }
    if (line && lineIndex < maxLines) this.context.fillText(line, x, y + lineIndex * lineHeight);
  }

  private roundRect(x: number, y: number, width: number, height: number, radius: number): void {
    const ctx = this.context;
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + width, y, x + width, y + height, radius);
    ctx.arcTo(x + width, y + height, x, y + height, radius);
    ctx.arcTo(x, y + height, x, y, radius);
    ctx.arcTo(x, y, x + width, y, radius);
    ctx.closePath();
  }
}

function shortRally(value: string): string {
  return value.replace('_RALLY', '');
}

function shortId(value: string | null): string {
  if (!value) return 'NONE';
  return value.replace('blue-', '').replace('-primary', '').replace('-secondary', '').toUpperCase();
}
