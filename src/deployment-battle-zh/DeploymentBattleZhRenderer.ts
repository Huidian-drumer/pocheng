import { G1_ROLE_DEFINITIONS } from '../game/g1/roleDefinitions';
import type { GameplayRole, Point, SquadState } from '../game/g1/types';
import { FRONTIER_VILLAGE_MAP, pointDistance } from '../game/g2/FrontierVillageMap';
import type { ObjectiveId, ObjectiveObservationView, RallyId } from '../game/g2/types';
import type { G4HalfSnapshot } from '../game/g4/types';
import { OBJECTIVE_COPY, ORDER_COPY, RALLY_COPY, ROLE_COPY, objectiveStatusCopy } from './zhCopy';

export type DeploymentBattleInputMode =
  | { kind: 'NONE' }
  | { kind: 'DEPLOY'; role: GameplayRole }
  | { kind: 'MUSTER' };

export interface DeploymentBattleSceneView {
  readonly snapshot: Readonly<G4HalfSnapshot>;
  readonly observation: Readonly<ObjectiveObservationView>;
  readonly mode: Readonly<DeploymentBattleInputMode>;
  readonly selectedSquadId: string | null;
  readonly previewPoint: Point | null;
  readonly feedbackTarget: ObjectiveId | null;
  readonly nowMs: number;
}

const WIDTH = 1280;
const HEIGHT = 720;
const WORLD_SCALE = 0.5;
const WORLD_ORIGIN: Readonly<Point> = Object.freeze({
  x: (WIDTH - FRONTIER_VILLAGE_MAP.world.width * WORLD_SCALE) / 2,
  y: 75,
});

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
]);

const TREES: readonly Point[] = Object.freeze([
  { x: 80, y: 120 }, { x: 160, y: 210 }, { x: 275, y: 145 }, { x: 1190, y: 120 },
  { x: 1350, y: 210 }, { x: 1410, y: 350 }, { x: 1360, y: 830 }, { x: 1240, y: 960 },
  { x: 1030, y: 1000 }, { x: 330, y: 985 }, { x: 145, y: 860 }, { x: 70, y: 680 },
  { x: 290, y: 355 }, { x: 1220, y: 590 }, { x: 330, y: 750 }, { x: 1060, y: 865 },
  { x: 420, y: 125 }, { x: 890, y: 130 }, { x: 1225, y: 350 }, { x: 195, y: 500 },
]);

export class DeploymentBattleZhRenderer {
  private readonly context: CanvasRenderingContext2D;

  public constructor(private readonly canvas: HTMLCanvasElement) {
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法创建战场画布。');
    this.context = context;
  }

  public render(scene: Readonly<DeploymentBattleSceneView>): void {
    const ctx = this.context;
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    this.drawBackdrop();
    ctx.save();
    ctx.translate(WORLD_ORIGIN.x, WORLD_ORIGIN.y);
    ctx.scale(WORLD_SCALE, WORLD_SCALE);
    this.drawTerrain();
    this.drawRoads();
    this.drawVillageBoundary();
    this.drawStructures();
    this.drawRallies(scene);
    this.drawObjectives(scene);
    this.drawSquads(scene);
    this.drawPreview(scene);
    ctx.restore();
    this.drawVignette();
  }

  public clientToWorld(clientX: number, clientY: number): Point {
    const point = this.clientToCanvas(clientX, clientY);
    return {
      x: (point.x - WORLD_ORIGIN.x) / WORLD_SCALE,
      y: (point.y - WORLD_ORIGIN.y) / WORLD_SCALE,
    };
  }

  public hitTestActiveRally(
    snapshot: Readonly<G4HalfSnapshot>,
    clientX: number,
    clientY: number,
  ): RallyId | null {
    const world = this.clientToWorld(clientX, clientY);
    const active = snapshot.runtime.rallies
      .filter((entry) => entry.active)
      .map((entry) => FRONTIER_VILLAGE_MAP.rallies[entry.id])
      .filter((entry) => pointDistance(world, entry.deploymentZone.center) <= entry.deploymentZone.radius)
      .sort((left, right) => pointDistance(world, left.deploymentZone.center)
        - pointDistance(world, right.deploymentZone.center));
    return active[0]?.id ?? null;
  }

  public hitTestObjective(
    observation: Readonly<ObjectiveObservationView>,
    clientX: number,
    clientY: number,
  ): ObjectiveId | null {
    const world = this.clientToWorld(clientX, clientY);
    return observation.objectives
      .filter((entry) => pointDistance(world, entry.position) <= entry.radius + 16)
      .sort((left, right) => pointDistance(world, left.position) - pointDistance(world, right.position))[0]?.id ?? null;
  }

  public hitTestOwnSquad(
    observation: Readonly<ObjectiveObservationView>,
    clientX: number,
    clientY: number,
  ): string | null {
    const world = this.clientToWorld(clientX, clientY);
    return observation.squads
      .filter((entry) => entry.faction === 'BLUE' && entry.alive)
      .map((entry) => ({ entry, distance: pointDistance(world, entry.position) }))
      .filter(({ entry, distance }) => distance <= G1_ROLE_DEFINITIONS[entry.role].radius + 20)
      .sort((left, right) => left.distance - right.distance)[0]?.entry.squadId ?? null;
  }

  public isInsideCanvas(clientX: number, clientY: number): boolean {
    const point = this.clientToCanvas(clientX, clientY);
    return point.x >= 0 && point.x <= WIDTH && point.y >= 0 && point.y <= HEIGHT;
  }

  private clientToCanvas(clientX: number, clientY: number): Point {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * WIDTH,
      y: ((clientY - rect.top) / Math.max(1, rect.height)) * HEIGHT,
    };
  }

  private drawBackdrop(): void {
    const ctx = this.context;
    const sky = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    sky.addColorStop(0, '#25494f');
    sky.addColorStop(0.35, '#315845');
    sky.addColorStop(1, '#182f2b');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = 'rgba(10, 26, 27, 0.35)';
    ctx.beginPath();
    ctx.moveTo(0, 175); ctx.lineTo(130, 80); ctx.lineTo(245, 168); ctx.lineTo(360, 72);
    ctx.lineTo(495, 174); ctx.lineTo(0, 280); ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(WIDTH, 150); ctx.lineTo(1155, 60); ctx.lineTo(1050, 160); ctx.lineTo(940, 72);
    ctx.lineTo(810, 168); ctx.lineTo(WIDTH, 290); ctx.closePath(); ctx.fill();
  }

  private drawTerrain(): void {
    const ctx = this.context;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.48)';
    ctx.shadowBlur = 36;
    ctx.shadowOffsetY = 18;
    ctx.fillStyle = '#6d8a45';
    this.polygon(FRONTIER_VILLAGE_MAP.groundNavigation.playableArea);
    ctx.fill();
    ctx.restore();
    const grass = ctx.createRadialGradient(760, 520, 110, 760, 520, 850);
    grass.addColorStop(0, '#84984f');
    grass.addColorStop(0.58, '#617f41');
    grass.addColorStop(1, '#284f3a');
    ctx.fillStyle = grass;
    this.polygon(FRONTIER_VILLAGE_MAP.groundNavigation.playableArea);
    ctx.fill();
    ctx.strokeStyle = 'rgba(199, 220, 153, 0.32)';
    ctx.lineWidth = 8;
    this.polygon(FRONTIER_VILLAGE_MAP.groundNavigation.playableArea);
    ctx.stroke();
    for (const tree of TREES) this.drawTree(tree);
  }

  private drawRoads(): void {
    const ctx = this.context;
    ctx.lineCap = 'round';
    for (const [from, control, to] of ROADS) {
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.quadraticCurveTo(control.x, control.y, to.x, to.y);
      ctx.strokeStyle = 'rgba(37, 31, 20, 0.42)';
      ctx.lineWidth = 52;
      ctx.stroke();
      ctx.strokeStyle = '#b59a60';
      ctx.lineWidth = 40;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(245, 223, 157, 0.26)';
      ctx.lineWidth = 6;
      ctx.setLineDash([18, 24]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  private drawVillageBoundary(): void {
    const ctx = this.context;
    ctx.fillStyle = 'rgba(211, 169, 91, 0.10)';
    this.polygon(FRONTIER_VILLAGE_MAP.villageDefenseArea);
    ctx.fill();
    ctx.strokeStyle = '#644329';
    ctx.lineWidth = 15;
    ctx.setLineDash([22, 10]);
    this.polygon(FRONTIER_VILLAGE_MAP.villageDefenseArea);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(231, 187, 103, 0.58)';
    ctx.lineWidth = 3;
    this.polygon(FRONTIER_VILLAGE_MAP.villageDefenseArea);
    ctx.stroke();
  }

  private drawStructures(): void {
    for (const obstacle of FRONTIER_VILLAGE_MAP.groundNavigation.obstacles) {
      const xs = obstacle.points.map((point) => point.x);
      const ys = obstacle.points.map((point) => point.y);
      const bounds = {
        left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys),
      };
      if (obstacle.id.includes('palisade')) this.drawPalisade(bounds);
      else this.drawBuilding(bounds, obstacle.id);
    }
  }

  private drawPalisade(bounds: { left: number; top: number; right: number; bottom: number }): void {
    const ctx = this.context;
    const width = bounds.right - bounds.left;
    const height = bounds.bottom - bounds.top;
    ctx.fillStyle = 'rgba(19, 14, 8, 0.35)';
    ctx.fillRect(bounds.left + 7, bounds.top + 11, width, height);
    ctx.fillStyle = '#704a28';
    ctx.fillRect(bounds.left, bounds.top, width, height);
    ctx.strokeStyle = '#b27a3e';
    ctx.lineWidth = 4;
    ctx.setLineDash([9, 6]);
    ctx.strokeRect(bounds.left, bounds.top, width, height);
    ctx.setLineDash([]);
  }

  private drawBuilding(
    bounds: { left: number; top: number; right: number; bottom: number },
    id: string,
  ): void {
    const ctx = this.context;
    const width = bounds.right - bounds.left;
    const height = bounds.bottom - bounds.top;
    const wallColor = id.includes('command') ? '#d4c191' : '#c9b480';
    const roofColor = id.includes('command') ? '#355f7b'
      : id.includes('granary') ? '#c67b35'
        : id.includes('barracks') ? '#a64735'
          : id.includes('workshop') ? '#8b5c3d' : '#785540';
    ctx.save();
    ctx.shadowColor = 'rgba(15, 17, 11, 0.50)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetX = 9;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = wallColor;
    ctx.fillRect(bounds.left, bounds.top + height * 0.18, width, height * 0.82);
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(bounds.left - 9, bounds.top + height * 0.28);
    ctx.lineTo(bounds.left + width * 0.5, bounds.top - 17);
    ctx.lineTo(bounds.right + 9, bounds.top + height * 0.28);
    ctx.lineTo(bounds.right - 3, bounds.top + height * 0.56);
    ctx.lineTo(bounds.left + 3, bounds.top + height * 0.56);
    ctx.closePath();
    ctx.fillStyle = roofColor;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 224, 165, 0.64)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#4b3422';
    ctx.fillRect(bounds.left + width * 0.43, bounds.bottom - height * 0.33, width * 0.18, height * 0.33);
  }

  private drawTree(point: Point): void {
    const ctx = this.context;
    ctx.fillStyle = 'rgba(10, 24, 13, 0.36)';
    ctx.beginPath();
    ctx.ellipse(point.x + 13, point.y + 18, 34, 15, 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#573b24';
    ctx.fillRect(point.x - 4, point.y + 2, 8, 31);
    ctx.fillStyle = '#1d5637';
    ctx.beginPath();
    ctx.moveTo(point.x, point.y - 39);
    ctx.lineTo(point.x - 28, point.y + 19);
    ctx.lineTo(point.x + 28, point.y + 19);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#3b7b46';
    ctx.beginPath();
    ctx.moveTo(point.x - 4, point.y - 31);
    ctx.lineTo(point.x - 18, point.y + 5);
    ctx.lineTo(point.x + 15, point.y + 5);
    ctx.closePath();
    ctx.fill();
  }

  private drawRallies(scene: Readonly<DeploymentBattleSceneView>): void {
    const ctx = this.context;
    for (const rallyState of scene.snapshot.runtime.rallies) {
      const zone = FRONTIER_VILLAGE_MAP.rallies[rallyState.id].deploymentZone;
      const active = rallyState.active;
      const deploymentMode = scene.mode.kind === 'DEPLOY';
      const pulse = 1 + Math.sin(scene.nowMs / 190) * 0.06;
      ctx.beginPath();
      ctx.arc(zone.center.x, zone.center.y, zone.radius * (active && deploymentMode ? pulse : 1), 0, Math.PI * 2);
      ctx.fillStyle = active
        ? deploymentMode ? 'rgba(45, 204, 255, 0.30)' : 'rgba(45, 172, 226, 0.15)'
        : 'rgba(80, 87, 78, 0.10)';
      ctx.fill();
      ctx.strokeStyle = active ? '#55d6ff' : 'rgba(213, 222, 206, 0.38)';
      ctx.lineWidth = active && deploymentMode ? 8 : 4;
      ctx.setLineDash(active ? [16, 8] : [8, 11]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.textAlign = 'center';
      ctx.font = '900 20px "Microsoft YaHei", sans-serif';
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(8, 25, 29, 0.82)';
      ctx.strokeText(active ? RALLY_COPY[rallyState.id].zone : `${RALLY_COPY[rallyState.id].direction}（不可用）`, zone.center.x, zone.center.y - zone.radius - 13);
      ctx.fillStyle = active ? '#dff8ff' : 'rgba(222, 229, 220, 0.68)';
      ctx.fillText(active ? RALLY_COPY[rallyState.id].zone : `${RALLY_COPY[rallyState.id].direction}（不可用）`, zone.center.x, zone.center.y - zone.radius - 13);
    }
    ctx.textAlign = 'left';
  }

  private drawObjectives(scene: Readonly<DeploymentBattleSceneView>): void {
    for (const objective of scene.observation.objectives) {
      const ctx = this.context;
      const blue = objective.owner === 'BLUE';
      const eligible = scene.mode.kind === 'MUSTER' && !blue;
      const pulse = 1 + Math.sin(scene.nowMs / 170) * 0.07;
      const color = objective.contested ? '#ffd166' : blue ? '#5ad6ff' : '#ff756d';
      ctx.beginPath();
      ctx.arc(objective.position.x, objective.position.y, (objective.radius + 7) * (eligible ? pulse : 1), 0, Math.PI * 2);
      ctx.fillStyle = objective.contested ? 'rgba(255, 196, 64, 0.24)' : 'rgba(15, 24, 25, 0.62)';
      ctx.fill();
      ctx.strokeStyle = eligible ? '#ffe176' : color;
      ctx.lineWidth = eligible ? 9 : objective.kind === 'PRIMARY' ? 8 : 6;
      ctx.stroke();
      if (objective.captureProgress > 0) {
        ctx.beginPath();
        ctx.arc(objective.position.x, objective.position.y, objective.radius + 17, -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * objective.captureProgress);
        ctx.strokeStyle = color;
        ctx.lineWidth = 9;
        ctx.lineCap = 'round';
        ctx.stroke();
      }
      ctx.textAlign = 'center';
      ctx.font = objective.kind === 'PRIMARY'
        ? '900 21px "Microsoft YaHei", sans-serif'
        : '900 17px "Microsoft YaHei", sans-serif';
      ctx.lineWidth = 7;
      ctx.strokeStyle = 'rgba(9, 17, 19, 0.92)';
      ctx.strokeText(OBJECTIVE_COPY[objective.id], objective.position.x, objective.position.y + 6);
      ctx.fillStyle = '#fff8e8';
      ctx.fillText(OBJECTIVE_COPY[objective.id], objective.position.x, objective.position.y + 6);
      ctx.font = '800 12px "Microsoft YaHei", sans-serif';
      const status = objectiveStatusCopy(
        objective.owner,
        objective.contested,
        objective.captureProgress,
        objective.capturingFaction,
      );
      ctx.fillStyle = 'rgba(6, 18, 21, 0.84)';
      this.roundRect(objective.position.x - 52, objective.position.y + objective.radius + 13, 104, 23, 11);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.fillText(status, objective.position.x, objective.position.y + objective.radius + 30);
      if (scene.feedbackTarget === objective.id) {
        ctx.beginPath();
        ctx.arc(objective.position.x, objective.position.y, objective.radius + 29, 0, Math.PI * 2);
        ctx.strokeStyle = '#fff2a8';
        ctx.lineWidth = 4;
        ctx.setLineDash([9, 8]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    this.context.textAlign = 'left';
  }

  private drawSquads(scene: Readonly<DeploymentBattleSceneView>): void {
    const living = scene.observation.squads.filter((entry) => entry.alive);
    for (const squad of living.filter((entry) => entry.faction === 'RED')) this.drawSquad(squad, false);
    for (const squad of living.filter((entry) => entry.faction === 'BLUE')) {
      this.drawSquad(squad, squad.squadId === scene.selectedSquadId);
    }
  }

  private drawSquad(squad: Readonly<SquadState>, selected: boolean): void {
    const ctx = this.context;
    const color = squad.faction === 'BLUE' ? '#55d6ff' : '#ff6f67';
    const dark = squad.faction === 'BLUE' ? '#185d85' : '#86332e';
    ctx.fillStyle = 'rgba(4, 11, 12, 0.42)';
    ctx.beginPath();
    ctx.ellipse(squad.position.x + 8, squad.position.y + 13, 29, 13, 0.12, 0, Math.PI * 2);
    ctx.fill();
    for (let index = 0; index < Math.min(5, squad.memberIds.length); index += 1) {
      const angle = (index / Math.max(1, Math.min(5, squad.memberIds.length))) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(squad.position.x + Math.cos(angle) * 13, squad.position.y + Math.sin(angle) * 9, 7, 0, Math.PI * 2);
      ctx.fillStyle = dark;
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(squad.position.x, squad.position.y, 20, 0, Math.PI * 2);
    ctx.fillStyle = dark;
    ctx.fill();
    ctx.strokeStyle = selected ? '#fff2a6' : color;
    ctx.lineWidth = selected ? 7 : 4;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 16px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(ROLE_COPY[squad.role].short, squad.position.x, squad.position.y + 1);
    ctx.fillStyle = 'rgba(5, 12, 14, 0.84)';
    ctx.fillRect(squad.position.x - 26, squad.position.y - 35, 52, 7);
    ctx.fillStyle = color;
    ctx.fillRect(squad.position.x - 26, squad.position.y - 35,
      52 * Math.max(0, Math.min(1, squad.hp / squad.maxHp)), 7);
    if (selected) {
      ctx.font = '800 12px "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#fff2a6';
      ctx.fillText(ORDER_COPY[squad.order], squad.position.x, squad.position.y + 36);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  private drawPreview(scene: Readonly<DeploymentBattleSceneView>): void {
    if (scene.mode.kind !== 'DEPLOY' || !scene.previewPoint) return;
    const active = scene.snapshot.runtime.rallies
      .filter((entry) => entry.active)
      .some((entry) => {
        const zone = FRONTIER_VILLAGE_MAP.rallies[entry.id].deploymentZone;
        return pointDistance(scene.previewPoint!, zone.center) <= zone.radius;
      });
    const ctx = this.context;
    ctx.save();
    ctx.globalAlpha = 0.78;
    ctx.beginPath();
    ctx.arc(scene.previewPoint.x, scene.previewPoint.y, 24, 0, Math.PI * 2);
    ctx.fillStyle = active ? 'rgba(35, 150, 205, 0.72)' : 'rgba(123, 78, 68, 0.72)';
    ctx.fill();
    ctx.strokeStyle = active ? '#b9f2ff' : '#ff9d91';
    ctx.lineWidth = 4;
    ctx.setLineDash([6, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 17px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(ROLE_COPY[scene.mode.role].short, scene.previewPoint.x, scene.previewPoint.y + 1);
    ctx.restore();
  }

  private drawVignette(): void {
    const ctx = this.context;
    const vignette = ctx.createRadialGradient(WIDTH / 2, HEIGHT / 2, 250, WIDTH / 2, HEIGHT / 2, 780);
    vignette.addColorStop(0, 'rgba(8, 18, 19, 0)');
    vignette.addColorStop(0.74, 'rgba(7, 18, 20, 0.10)');
    vignette.addColorStop(1, 'rgba(3, 10, 13, 0.64)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  }

  private polygon(points: readonly Point[]): void {
    const ctx = this.context;
    ctx.beginPath();
    points.forEach((point, index) => {
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    });
    ctx.closePath();
  }

  private roundRect(x: number, y: number, width: number, height: number, radius: number): void {
    this.context.beginPath();
    this.context.roundRect(x, y, width, height, radius);
  }
}
