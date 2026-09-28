import type { Point } from './types';

export type PlayerCommandMode = 'SELECT' | 'MOVE' | 'ATTACK';
export type PointerIntentSource = 'mouse' | 'touch' | 'pen';

export type PlayerIntent =
  | { kind: 'WORLD_TAP'; position: Point; source: PointerIntentSource }
  | { kind: 'SET_MODE'; mode: PlayerCommandMode }
  | { kind: 'ISSUE_HOLD' }
  | { kind: 'ISSUE_RETREAT' }
  | { kind: 'RESET_FIXTURE' };

export interface PointerIntentInput {
  clientX: number;
  clientY: number;
  pointerType?: string;
}

/**
 * Converts browser-specific pointer data into an engine-independent player
 * intent. Mouse and touch use the same semantic path; source is diagnostic
 * metadata only and must not affect the generated GameplayCommand.
 */
export function normalizeWorldTapIntent(
  input: Readonly<PointerIntentInput>,
  clientToWorld: (clientX: number, clientY: number) => Point,
): PlayerIntent {
  return {
    kind: 'WORLD_TAP',
    position: clientToWorld(input.clientX, input.clientY),
    source: normalizePointerSource(input.pointerType),
  };
}

export function normalizePointerSource(pointerType?: string): PointerIntentSource {
  if (pointerType === 'touch') return 'touch';
  if (pointerType === 'pen') return 'pen';
  return 'mouse';
}
