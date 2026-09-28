export type G1DebugRole = 'infantry' | 'spearman' | 'archer' | 'shield';
export type G1DebugFaction = 'player' | 'enemy';
export type G1DebugOrder = 'IDLE' | 'MOVING' | 'ATTACKING' | 'HOLDING' | 'RETREATING' | 'DEAD';

export interface G1DebugPoint {
  x: number;
  y: number;
}

export interface G1DebugObstacleView {
  points: readonly G1DebugPoint[];
}

export interface G1DebugSquadView {
  id: string;
  faction: G1DebugFaction;
  role: G1DebugRole;
  position: G1DebugPoint;
  hp: number;
  maxHp: number;
  alive: boolean;
  order: G1DebugOrder;
  destination: G1DebugPoint | null;
  holdAnchor: G1DebugPoint | null;
  attackTargetId: string | null;
}

export interface G1DebugSceneView {
  tick: number;
  width: number;
  height: number;
  obstacles: readonly G1DebugObstacleView[];
  rally: G1DebugPoint;
  enemyArea: { center: G1DebugPoint; radius: number };
  squads: readonly G1DebugSquadView[];
  selectedSquadId: string | null;
}

const ROLE_GLYPHS: Record<G1DebugRole, string> = {
  infantry: 'I',
  spearman: 'S',
  archer: 'A',
  shield: 'D',
};

export class G1DebugRenderer {
  private readonly context: CanvasRenderingContext2D;
  private viewWidth = 1;
  private viewHeight = 1;

  public constructor(private readonly canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('G1 debug Canvas 2D context is unavailable.');
    this.context = context;
  }

  public render(scene: Readonly<G1DebugSceneView>): void {
    this.resizeToDisplaySize();
    this.viewWidth = Math.max(1, scene.width);
    this.viewHeight = Math.max(1, scene.height);
    const ctx = this.context;
    ctx.save();
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.scale(this.canvas.width / this.viewWidth, this.canvas.height / this.viewHeight);
    this.drawGround(scene);
    this.drawRally(scene.rally);
    this.drawEnemyArea(scene.enemyArea.center, scene.enemyArea.radius);
    scene.obstacles.forEach((obstacle) => this.drawObstacle(obstacle));
    scene.squads.forEach((squad) => this.drawIntent(scene, squad));
    [...scene.squads]
      .sort((left, right) => left.position.y - right.position.y)
      .forEach((squad) => this.drawSquad(squad, squad.id === scene.selectedSquadId));
    this.drawEvidenceHud(scene);
    ctx.restore();
  }

  public clientToWorld(clientX: number, clientY: number): G1DebugPoint {
    const bounds = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - bounds.left) / Math.max(1, bounds.width)) * this.viewWidth,
      y: ((clientY - bounds.top) / Math.max(1, bounds.height)) * this.viewHeight,
    };
  }

  private resizeToDisplaySize(): void {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(this.canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(this.canvas.clientHeight * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  private drawGround(scene: Readonly<G1DebugSceneView>): void {
    const ctx = this.context;
    const gradient = ctx.createLinearGradient(0, 0, 0, scene.height);
    gradient.addColorStop(0, '#49624a');
    gradient.addColorStop(1, '#344938');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, scene.width, scene.height);

    ctx.fillStyle = 'rgba(186, 157, 104, 0.42)';
    ctx.beginPath();
    ctx.moveTo(0, scene.height * 0.55);
    ctx.bezierCurveTo(scene.width * 0.25, scene.height * 0.43, scene.width * 0.55, scene.height * 0.62, scene.width, scene.height * 0.46);
    ctx.lineTo(scene.width, scene.height * 0.65);
    ctx.bezierCurveTo(scene.width * 0.55, scene.height * 0.76, scene.width * 0.25, scene.height * 0.58, 0, scene.height * 0.72);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(229, 233, 211, 0.07)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= scene.width; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, scene.height); ctx.stroke();
    }
    for (let y = 0; y <= scene.height; y += 40) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(scene.width, y); ctx.stroke();
    }
  }

  private drawRally(position: G1DebugPoint): void {
    const ctx = this.context;
    ctx.save();
    ctx.translate(position.x, position.y);
    ctx.fillStyle = 'rgba(55, 159, 232, 0.17)';
    ctx.strokeStyle = '#72c6ff';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, 44, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, 25); ctx.lineTo(0, -30); ctx.lineTo(26, -18); ctx.lineTo(0, -5); ctx.stroke();
    ctx.fillStyle = '#d8f2ff'; ctx.font = '900 12px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('BLUE RALLY', 0, 62);
    ctx.restore();
  }

  private drawEnemyArea(center: G1DebugPoint, radius: number): void {
    const ctx = this.context;
    ctx.save();
    ctx.setLineDash([10, 7]);
    ctx.fillStyle = 'rgba(225, 81, 58, 0.12)';
    ctx.strokeStyle = '#f0836f';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(center.x, center.y, radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffd0c6'; ctx.font = '900 12px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('RED TARGET AREA', center.x, center.y - radius - 9);
    ctx.restore();
  }

  private drawObstacle(obstacle: Readonly<G1DebugObstacleView>): void {
    if (obstacle.points.length < 3) return;
    const ctx = this.context;
    ctx.save();
    ctx.fillStyle = '#25312b';
    ctx.strokeStyle = '#8e9a7b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    obstacle.points.forEach((point, index) => index === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y));
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.beginPath();
    obstacle.points.slice(0, 3).forEach((point, index) => index === 0 ? ctx.moveTo(point.x + 4, point.y + 5) : ctx.lineTo(point.x + 4, point.y + 5));
    ctx.stroke();
    ctx.restore();
  }

  private drawIntent(scene: Readonly<G1DebugSceneView>, squad: Readonly<G1DebugSquadView>): void {
    const ctx = this.context;
    const color = squad.faction === 'player' ? '#7dcaff' : '#ff8d77';
    if (squad.destination) {
      ctx.save(); ctx.setLineDash([6, 6]); ctx.strokeStyle = color; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(squad.position.x, squad.position.y); ctx.lineTo(squad.destination.x, squad.destination.y); ctx.stroke();
      ctx.setLineDash([]); ctx.beginPath(); ctx.arc(squad.destination.x, squad.destination.y, 8, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
    if (squad.holdAnchor) {
      ctx.save(); ctx.strokeStyle = '#f2d06e'; ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.arc(squad.holdAnchor.x, squad.holdAnchor.y, 54, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
    if (squad.attackTargetId) {
      const target = scene.squads.find((candidate) => candidate.id === squad.attackTargetId);
      if (target) {
        ctx.save(); ctx.strokeStyle = '#ffbc62'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(squad.position.x, squad.position.y); ctx.lineTo(target.position.x, target.position.y); ctx.stroke(); ctx.restore();
      }
    }
  }

  private drawSquad(squad: Readonly<G1DebugSquadView>, selected: boolean): void {
    const ctx = this.context;
    const friendly = squad.faction === 'player';
    ctx.save();
    ctx.translate(squad.position.x, squad.position.y);
    ctx.globalAlpha = squad.alive ? 1 : 0.28;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.beginPath(); ctx.ellipse(3, 10, 23, 10, 0, 0, Math.PI * 2); ctx.fill();
    if (selected) {
      ctx.strokeStyle = '#ffe17b'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = friendly ? '#318ed1' : '#c84d3b';
    ctx.strokeStyle = friendly ? '#bde9ff' : '#ffd1c6';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, 19, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff8df'; ctx.font = '1000 15px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(ROLE_GLYPHS[squad.role], 0, 0);
    ctx.fillStyle = '#0b1110'; ctx.fillRect(-24, -32, 48, 6);
    ctx.fillStyle = squad.hp / Math.max(1, squad.maxHp) > 0.35 ? '#71d38b' : '#f0a05f';
    ctx.fillRect(-23, -31, 46 * Math.max(0, squad.hp / Math.max(1, squad.maxHp)), 4);
    ctx.fillStyle = '#f5f0de'; ctx.font = '800 9px sans-serif'; ctx.fillText(squad.order, 0, 31);
    ctx.restore();
  }

  private drawEvidenceHud(scene: Readonly<G1DebugSceneView>): void {
    const selected = scene.selectedSquadId
      ? scene.squads.find((squad) => squad.id === scene.selectedSquadId)
      : undefined;
    const ctx = this.context;
    ctx.save();
    ctx.fillStyle = 'rgba(7, 14, 13, 0.88)';
    ctx.strokeStyle = '#e7bd62';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(12, scene.height - 58, 460, 44, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f0c762';
    ctx.font = '1000 12px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`G1 DEBUG ONLY · FIXED 50ms · TICK ${scene.tick}`, 23, scene.height - 48);
    ctx.fillStyle = '#d9e8e1';
    ctx.font = '800 10px Consolas, monospace';
    const detail = selected
      ? `${selected.id} · ${selected.order} · HP ${Math.ceil(selected.hp)}/${selected.maxHp}`
      : 'NO SQUAD SELECTED';
    ctx.fillText(detail, 23, scene.height - 31);
    ctx.restore();
  }
}
