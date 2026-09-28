import { CURRENT_SCENARIOS, WORLD_HEIGHT, WORLD_WIDTH } from '../game/constants';
import type { BattleViewState, Point } from '../game/types';

export interface CameraState { center: Point; zoom: number; followingUnitId: string | null; home: Point }
export type CameraCommand =
  | { kind: 'camera-pan'; delta: Point }
  | { kind: 'camera-zoom'; factor: number }
  | { kind: 'camera-home' }
  | { kind: 'camera-focus-point'; position: Point };

export class CameraController {
  private state: CameraState = { center: { x: 600, y: 575 }, zoom: 1.12, followingUnitId: null, home: { x: 600, y: 575 } };
  private targetCenter: Point = { ...this.state.center };
  private targetZoom = this.state.zoom;
  private lastSessionId = -1;

  public getState(): Readonly<CameraState> { return this.state; }

  public handle(command: CameraCommand, view: Readonly<BattleViewState>): void {
    if (command.kind === 'camera-pan') {
      this.state.followingUnitId = null;
      this.targetCenter = this.clampCenter({ x: this.targetCenter.x + command.delta.x, y: this.targetCenter.y + command.delta.y });
    } else if (command.kind === 'camera-zoom') {
      this.targetZoom = Math.max(0.82, Math.min(1.38, this.targetZoom * command.factor));
    } else if (command.kind === 'camera-home') {
      this.state.followingUnitId = null; this.targetCenter = { ...this.state.home }; this.targetZoom = 1.12;
    } else {
      const unit = view.units.filter((item) => item.faction === 'player')
        .sort((a, b) => this.distance(a.position, command.position) - this.distance(b.position, command.position))[0];
      if (unit && this.distance(unit.position, command.position) <= 35) {
        this.state.followingUnitId = unit.id; this.targetCenter = { ...unit.position }; this.targetZoom = Math.max(this.targetZoom, 1.24);
      }
    }
  }

  public update(view: Readonly<BattleViewState>): void {
    if (view.sessionId !== this.lastSessionId) {
      this.lastSessionId = view.sessionId;
      const home = CURRENT_SCENARIOS[view.phase].cameraHome;
      this.state.home = { ...home }; this.state.center = { ...home }; this.targetCenter = { ...home };
      this.state.zoom = 1.12; this.targetZoom = 1.12; this.state.followingUnitId = null;
    }
    if (this.state.followingUnitId) {
      const unit = view.units.find((item) => item.id === this.state.followingUnitId);
      if (unit) this.targetCenter = { ...unit.position }; else this.state.followingUnitId = null;
    }
    this.state.center.x += (this.targetCenter.x - this.state.center.x) * 0.16;
    this.state.center.y += (this.targetCenter.y - this.state.center.y) * 0.16;
    this.state.zoom += (this.targetZoom - this.state.zoom) * 0.18;
  }

  private clampCenter(point: Point): Point { return { x: Math.max(150, Math.min(WORLD_WIDTH - 150, point.x)), y: Math.max(80, Math.min(WORLD_HEIGHT - 80, point.y)) }; }
  private distance(a: Point, b: Point): number { return Math.hypot(a.x - b.x, a.y - b.y); }
}
