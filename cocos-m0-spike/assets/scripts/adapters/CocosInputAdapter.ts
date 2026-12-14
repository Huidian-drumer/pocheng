import { Camera, EventKeyboard, EventMouse, Input, KeyCode, Vec3, geometry, input } from 'cc';
import type { InputSink } from './PresentationTypes';
import { worldToSimulation } from '../presentation/CoordinateMapper';

const DEPLOY_POINT = { x: 600, y: 585 } as const;
const MOVE_TARGET = { x: 600, y: 465 } as const;

export class CocosInputAdapter {
  private dragging = false;
  private movedDuringDrag = false;
  private readonly ray = new geometry.Ray();

  constructor(
    private readonly camera: Camera,
    private readonly sink: InputSink,
  ) {}

  public attach(): void {
    input.on(Input.EventType.MOUSE_DOWN, this.onMouseDown, this);
    input.on(Input.EventType.MOUSE_MOVE, this.onMouseMove, this);
    input.on(Input.EventType.MOUSE_UP, this.onMouseUp, this);
    input.on(Input.EventType.MOUSE_WHEEL, this.onMouseWheel, this);
    input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
  }

  public detach(): void {
    input.off(Input.EventType.MOUSE_DOWN, this.onMouseDown, this);
    input.off(Input.EventType.MOUSE_MOVE, this.onMouseMove, this);
    input.off(Input.EventType.MOUSE_UP, this.onMouseUp, this);
    input.off(Input.EventType.MOUSE_WHEEL, this.onMouseWheel, this);
    input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this);
  }

  private onMouseDown(event: EventMouse): void {
    if (event.getButton() === EventMouse.BUTTON_RIGHT || event.getButton() === EventMouse.BUTTON_MIDDLE) {
      this.dragging = true;
      this.movedDuringDrag = false;
    }
  }

  private onMouseMove(event: EventMouse): void {
    if (!this.dragging) return;
    const delta = event.getDelta();
    if (Math.abs(delta.x) + Math.abs(delta.y) > 0) this.movedDuringDrag = true;
    this.sink.sendCameraCommand({ kind: 'pan', deltaX: -delta.x * 0.018, deltaZ: delta.y * 0.018 });
  }

  private onMouseUp(event: EventMouse): void {
    if (event.getButton() === EventMouse.BUTTON_RIGHT || event.getButton() === EventMouse.BUTTON_MIDDLE) {
      this.dragging = false;
      return;
    }
    if (event.getButton() !== EventMouse.BUTTON_LEFT || this.movedDuringDrag) return;
    const location = event.getLocation();
    this.camera.screenPointToRay(location.x, location.y, this.ray);
    if (Math.abs(this.ray.d.y) < 1e-5) return;
    const distance = -this.ray.o.y / this.ray.d.y;
    if (distance <= 0) return;
    const world = new Vec3(
      this.ray.o.x + this.ray.d.x * distance,
      0,
      this.ray.o.z + this.ray.d.z * distance,
    );
    this.sink.sendGameCommand({ kind: 'map-click', position: worldToSimulation(world) });
  }

  private onMouseWheel(event: EventMouse): void {
    this.sink.sendCameraCommand({ kind: 'zoom', delta: event.getScrollY() > 0 ? 0.75 : -0.75 });
  }

  private onKeyDown(event: EventKeyboard): void {
    switch (event.keyCode) {
      case KeyCode.KEY_D:
        this.sink.sendGameCommand({ kind: 'choose-deployment', unitType: 'infantry' });
        this.sink.sendGameCommand({ kind: 'map-click', position: DEPLOY_POINT });
        break;
      case KeyCode.KEY_S:
        this.sink.sendGameCommand({ kind: 'map-click', position: DEPLOY_POINT });
        break;
      case KeyCode.KEY_M:
        this.sink.sendGameCommand({ kind: 'map-click', position: MOVE_TARGET });
        break;
      case KeyCode.KEY_B:
        this.sink.sendGameCommand({ kind: 'map-click', position: { x: 355, y: 320 } });
        break;
      case KeyCode.KEY_P:
        this.sink.requestEvidenceCapture();
        break;
      case KeyCode.KEY_R:
        this.sink.sendGameCommand({ kind: 'restart' });
        break;
      case KeyCode.KEY_H:
        this.sink.sendCameraCommand({ kind: 'home' });
        break;
      case KeyCode.ARROW_LEFT:
        this.sink.sendCameraCommand({ kind: 'pan', deltaX: -0.8, deltaZ: 0 });
        break;
      case KeyCode.ARROW_RIGHT:
        this.sink.sendCameraCommand({ kind: 'pan', deltaX: 0.8, deltaZ: 0 });
        break;
      case KeyCode.ARROW_UP:
        this.sink.sendCameraCommand({ kind: 'pan', deltaX: 0, deltaZ: -0.8 });
        break;
      case KeyCode.ARROW_DOWN:
        this.sink.sendCameraCommand({ kind: 'pan', deltaX: 0, deltaZ: 0.8 });
        break;
      case KeyCode.KEY_F:
        this.sink.sendCameraCommand({ kind: 'focus-selected' });
        break;
      case KeyCode.DIGIT_1:
        this.sink.sendCameraCommand({ kind: 'focus-visibility', state: 'visible' });
        break;
      case KeyCode.DIGIT_2:
        this.sink.sendCameraCommand({ kind: 'focus-visibility', state: 'explored' });
        break;
      case KeyCode.DIGIT_3:
        this.sink.sendCameraCommand({ kind: 'focus-visibility', state: 'unexplored' });
        break;
    }
  }
}
