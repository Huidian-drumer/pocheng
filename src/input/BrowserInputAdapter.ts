import type { CameraCommand, CameraState } from '../camera/CameraController';
import { WORLD_HEIGHT, WORLD_WIDTH } from '../game/constants';
import type { FortificationType, GameCommand, Point, SiegeWeaponType, UnitType } from '../game/types';
import { screenToWorld } from '../render/world/projection';
import type { InputAdapter } from './InputAdapter';

export class BrowserInputAdapter implements InputAdapter {
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly cards: NodeListOf<HTMLButtonElement>,
    private readonly siegeCards: NodeListOf<HTMLButtonElement>,
    private readonly fortificationCards: NodeListOf<HTMLButtonElement>,
    private readonly gateControls: NodeListOf<HTMLButtonElement>,
    private readonly restartButton: HTMLButtonElement,
    private readonly homeButton: HTMLButtonElement,
  ) {}

  public connect(
    dispatch: (command: GameCommand) => void,
    dispatchCamera: (command: CameraCommand) => void,
    getCameraState: () => Readonly<CameraState>,
  ): () => void {
    const cleanups: Array<() => void> = [];
    const toWorld = (clientX: number, clientY: number): Point => {
      const bounds = this.canvas.getBoundingClientRect();
      return screenToWorld({ x: ((clientX - bounds.left) / bounds.width) * WORLD_WIDTH, y: ((clientY - bounds.top) / bounds.height) * WORLD_HEIGHT }, getCameraState());
    };

    let dragStart: Point | null = null; let dragLast: Point | null = null; let dragged = false;
    const pointerDown = (event: PointerEvent): void => { if (event.button !== 0) return; dragStart = { x: event.clientX, y: event.clientY }; dragLast = { ...dragStart }; dragged = false; this.canvas.setPointerCapture(event.pointerId); };
    const pointerMove = (event: PointerEvent): void => {
      if (dragStart && dragLast) {
        if (Math.hypot(event.clientX - dragStart.x, event.clientY - dragStart.y) > 5) dragged = true;
        if (dragged) {
          const previous = toWorld(dragLast.x, dragLast.y); const current = toWorld(event.clientX, event.clientY);
          dispatchCamera({ kind: 'camera-pan', delta: { x: previous.x - current.x, y: previous.y - current.y } });
          dragLast = { x: event.clientX, y: event.clientY };
        }
        return;
      }
      dispatch({ kind: 'preview-fortification', position: toWorld(event.clientX, event.clientY) });
    };
    const pointerUp = (event: PointerEvent): void => { if (!dragged && dragStart) dispatch({ kind: 'map-click', position: toWorld(event.clientX, event.clientY) }); dragStart = null; dragLast = null; window.setTimeout(() => { dragged = false; }, 0); };
    const pointerLeave = (): void => { if (!dragStart) dispatch({ kind: 'clear-fortification-preview' }); };
    const wheel = (event: WheelEvent): void => { event.preventDefault(); dispatchCamera({ kind: 'camera-zoom', factor: event.deltaY < 0 ? 1.1 : 0.9 }); };
    const doubleClick = (event: MouseEvent): void => { event.preventDefault(); dispatchCamera({ kind: 'camera-focus-point', position: toWorld(event.clientX, event.clientY) }); };
    this.canvas.addEventListener('pointerdown', pointerDown); this.canvas.addEventListener('pointermove', pointerMove);
    this.canvas.addEventListener('pointerup', pointerUp); this.canvas.addEventListener('pointerleave', pointerLeave);
    this.canvas.addEventListener('wheel', wheel, { passive: false }); this.canvas.addEventListener('dblclick', doubleClick);
    cleanups.push(() => { this.canvas.removeEventListener('pointerdown', pointerDown); this.canvas.removeEventListener('pointermove', pointerMove); this.canvas.removeEventListener('pointerup', pointerUp); this.canvas.removeEventListener('pointerleave', pointerLeave); this.canvas.removeEventListener('wheel', wheel); this.canvas.removeEventListener('dblclick', doubleClick); });

    this.cards.forEach((card) => { const handler = (): void => { const type = card.dataset.unitType as UnitType | undefined; if (type) dispatch({ kind: 'choose-deployment', unitType: type }); }; card.addEventListener('click', handler); cleanups.push(() => card.removeEventListener('click', handler)); });
    this.siegeCards.forEach((card) => { const handler = (): void => { const type = card.dataset.siegeType as SiegeWeaponType | undefined; if (type) dispatch({ kind: 'choose-siege', siegeType: type }); }; card.addEventListener('click', handler); cleanups.push(() => card.removeEventListener('click', handler)); });
    this.fortificationCards.forEach((card) => { const handler = (): void => { const type = card.dataset.fortificationType as FortificationType | undefined; if (type) dispatch({ kind: 'choose-fortification', fortificationType: type }); }; card.addEventListener('click', handler); cleanups.push(() => card.removeEventListener('click', handler)); });
    this.gateControls.forEach((button) => { const handler = (): void => { const action = button.dataset.gateAction as 'open' | 'close' | 'emergency-close' | 'repair' | undefined; if (action) dispatch({ kind: 'gate-control', action }); }; button.addEventListener('click', handler); cleanups.push(() => button.removeEventListener('click', handler)); });
    const restart = (): void => dispatch({ kind: 'restart' }); this.restartButton.addEventListener('click', restart); cleanups.push(() => this.restartButton.removeEventListener('click', restart));
    const home = (): void => dispatchCamera({ kind: 'camera-home' }); this.homeButton.addEventListener('click', home); cleanups.push(() => this.homeButton.removeEventListener('click', home));
    const keydown = (event: KeyboardEvent): void => { if (event.key === 'Escape') dispatch({ kind: 'cancel-interaction' }); if (event.key.toLowerCase() === 'h') dispatchCamera({ kind: 'camera-home' }); };
    window.addEventListener('keydown', keydown); cleanups.push(() => window.removeEventListener('keydown', keydown));
    return () => cleanups.forEach((cleanup) => cleanup());
  }
}
