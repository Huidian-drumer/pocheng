import { Camera, Vec3 } from 'cc';
import type { CameraCommand } from '../adapters/PresentationTypes';
import { simulationToWorld } from './CoordinateMapper';

export class CameraPresenter {
  private readonly center = new Vec3();
  private orthoHeight = 9.5;
  private readonly cameraOffset = new Vec3(10.5, 12.5, 14.5);

  constructor(public readonly camera: Camera) {
    this.camera.projection = Camera.ProjectionType.ORTHO;
    this.home();
  }

  public handle(command: CameraCommand): void {
    switch (command.kind) {
      case 'pan':
        this.center.x += command.deltaX;
        this.center.z += command.deltaZ;
        this.clampCenter();
        this.apply();
        break;
      case 'zoom':
        this.orthoHeight = Math.max(4.5, Math.min(14, this.orthoHeight + command.delta));
        this.apply();
        break;
      case 'home':
        this.home();
        break;
      case 'focus':
        this.focus(command.point);
        break;
      case 'focus-selected':
      case 'focus-visibility':
        break;
    }
  }

  public home(): void {
    const home = simulationToWorld({ x: 600, y: 480 });
    this.center.set(home.x, 0.25, home.z);
    this.orthoHeight = 9.5;
    this.apply();
  }

  public focus(point: { x: number; y: number }): void {
    const world = simulationToWorld(point);
    this.center.set(world.x, 0.25, world.z);
    this.apply();
  }

  public zoomValue(): number {
    return this.orthoHeight;
  }

  public centerValue(): { x: number; z: number } {
    return { x: this.center.x, z: this.center.z };
  }

  private clampCenter(): void {
    this.center.x = Math.max(-9, Math.min(9, this.center.x));
    this.center.z = Math.max(-4.8, Math.min(5.2, this.center.z));
  }

  private apply(): void {
    const position = this.center.clone().add(this.cameraOffset);
    this.camera.node.setWorldPosition(position);
    this.camera.node.lookAt(this.center, Vec3.UP);
    this.camera.orthoHeight = this.orthoHeight;
  }
}
