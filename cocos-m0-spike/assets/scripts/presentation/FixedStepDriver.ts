export interface FixedStepFrame {
  steps: number;
  interpolationAlpha: number;
}

/** Keeps gameplay at a deterministic 50 ms cadence while presentation stays frame-rate independent. */
export class FixedStepDriver {
  private accumulator = 0;

  constructor(
    public readonly stepSeconds = 0.05,
    private readonly maxFrameSeconds = 0.25,
  ) {}

  public advance(frameSeconds: number, step: (dt: number) => void): FixedStepFrame {
    this.accumulator += Math.min(Math.max(frameSeconds, 0), this.maxFrameSeconds);
    let steps = 0;
    while (this.accumulator + 1e-9 >= this.stepSeconds) {
      step(this.stepSeconds);
      this.accumulator -= this.stepSeconds;
      steps += 1;
    }
    return { steps, interpolationAlpha: this.accumulator / this.stepSeconds };
  }

  public reset(): void {
    this.accumulator = 0;
  }
}

