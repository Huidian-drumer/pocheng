import type { G3TraceEvent, G3TraceEventKind } from './types';

const MAX_TRACE_EVENTS = 4_096;

/** Deterministic, wall-clock-free evidence ledger for the G3 decision chain. */
export class DefenseTrace {
  private sequence = 0;
  private readonly events: G3TraceEvent[] = [];

  public record(
    tick: number,
    kind: G3TraceEventKind,
    message: string,
    details: Readonly<Record<string, string | number | boolean | null>> = {},
    references: Readonly<{ squadId?: string; objectiveId?: G3TraceEvent['objectiveId']; commandId?: string }> = {},
  ): G3TraceEvent {
    this.sequence += 1;
    const event: G3TraceEvent = {
      sequence: this.sequence,
      tick,
      timeSeconds: tick * 0.05,
      kind,
      ...references,
      message,
      details: { ...details },
    };
    if (this.events.length >= MAX_TRACE_EVENTS) this.events.shift();
    this.events.push(event);
    return deepFreeze(structuredClone(event));
  }

  public getAll(): readonly G3TraceEvent[] {
    return deepFreeze(structuredClone(this.events));
  }

  public getRecent(limit = 18): readonly G3TraceEvent[] {
    const safeLimit = Math.max(0, Math.min(MAX_TRACE_EVENTS, Math.trunc(limit)));
    return deepFreeze(structuredClone(this.events.slice(-safeLimit)));
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}
