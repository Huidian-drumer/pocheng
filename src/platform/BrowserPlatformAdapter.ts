import type { PlatformAdapter } from './PlatformAdapter';

export class BrowserPlatformAdapter implements PlatformAdapter {
  public now(): number {
    return performance.now();
  }

  public requestFrame(callback: FrameRequestCallback): number {
    return window.requestAnimationFrame(callback);
  }

  public cancelFrame(handle: number): void {
    window.cancelAnimationFrame(handle);
  }

  public onVisibilityChange(listener: (visible: boolean) => void): () => void {
    const handleVisibilityChange = (): void => listener(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }
}
