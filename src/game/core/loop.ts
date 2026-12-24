import { FIXED_DT, MAX_ACCUMULATOR } from './constants';

export interface LoopHooks {
  /** One fixed step. */
  step(dt: number): void;
  /** Once per displayed frame. alpha = interpolation 0..1 between the last two steps, dt = real seconds (clamped). */
  frame(alpha: number, dt: number): void;
  /** Sim speed multiplier: slow motion, pause = 0. */
  timeScale(): number;
}

/** Fixed-timestep driver. `advance` is separate from the clock so tests and scripted captures can drive it. */
export class Loop {
  private acc = 0;
  steps = 0;
  frames = 0;

  constructor(private readonly hooks: LoopHooks) {}

  advance(realDt: number): void {
    const dt = realDt > MAX_ACCUMULATOR ? MAX_ACCUMULATOR : realDt < 0 ? 0 : realDt;
    this.acc += dt * this.hooks.timeScale();
    if (this.acc > MAX_ACCUMULATOR) this.acc = MAX_ACCUMULATOR;
    while (this.acc >= FIXED_DT) {
      this.hooks.step(FIXED_DT);
      this.acc -= FIXED_DT;
      this.steps++;
    }
    this.hooks.frame(this.acc / FIXED_DT, dt);
    this.frames++;
  }
}
