export interface PlatformAdapter {
  now(): number;
  requestFrame(callback: FrameRequestCallback): number;
  cancelFrame(handle: number): void;
  onVisibilityChange(listener: (visible: boolean) => void): () => void;
}
