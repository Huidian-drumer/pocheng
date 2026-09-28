import type { GameCommand } from '../game/types';
import type { CameraCommand, CameraState } from '../camera/CameraController';

export interface InputAdapter {
  connect(
    dispatch: (command: GameCommand) => void,
    dispatchCamera: (command: CameraCommand) => void,
    getCameraState: () => Readonly<CameraState>,
  ): () => void;
}
