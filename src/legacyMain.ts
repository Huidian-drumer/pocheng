import './style.css';
import { BrowserInputAdapter } from './input/BrowserInputAdapter';
import { BrowserPlatformAdapter } from './platform/BrowserPlatformAdapter';
import { CanvasRenderer } from './render/CanvasRenderer';
import { GameRuntime } from './runtime/GameRuntime';
import { GameHud } from './ui/GameHud';

function requiredElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Required legacy element not found: ${selector}`);
  return element;
}

/**
 * Preserved Future-Siege presentation entry point.
 *
 * G1 does not import this module unless `?legacy=1` is explicitly requested,
 * which keeps the active VillageControlFixture free from the old MAP-01 siege
 * runtime while retaining a runnable regression surface.
 */
export function startLegacyRuntime(): () => void {
  const canvas = requiredElement<HTMLCanvasElement>('#battle-canvas');
  const cards = document.querySelectorAll<HTMLButtonElement>('[data-unit-type]');
  const siegeCards = document.querySelectorAll<HTMLButtonElement>('[data-siege-type]');
  const fortificationCards = document.querySelectorAll<HTMLButtonElement>('[data-fortification-type]');
  const gateControls = document.querySelectorAll<HTMLButtonElement>('[data-gate-action]');
  const restartButton = requiredElement<HTMLButtonElement>('#restart-button');
  const cameraHomeButton = requiredElement<HTMLButtonElement>('#camera-home-button');
  const gameRoot = requiredElement<HTMLElement>('#game-root');

  const runtime = new GameRuntime(
    new BrowserPlatformAdapter(),
    new BrowserInputAdapter(canvas, cards, siegeCards, fortificationCards, gateControls, restartButton, cameraHomeButton),
    new CanvasRenderer(canvas),
    new GameHud(gameRoot, cards),
  );
  runtime.start();
  return () => runtime.stop();
}
