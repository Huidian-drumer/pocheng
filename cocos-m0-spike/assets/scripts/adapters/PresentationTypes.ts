import type { FogState, GameCommand, Point } from '../core/types';

export type CameraCommand =
  | { kind: 'pan'; deltaX: number; deltaZ: number }
  | { kind: 'zoom'; delta: number }
  | { kind: 'home' }
  | { kind: 'focus-selected' }
  | { kind: 'focus'; point: Point }
  | { kind: 'focus-visibility'; state: FogState };

export interface InputSink {
  sendGameCommand(command: GameCommand): void;
  sendCameraCommand(command: CameraCommand): void;
  requestEvidenceCapture(): void;
}
