import { clamp } from "./math.ts";

export class Clock {
  private last = 0;
  private accumulated = 0;
  time = 0;
  deltaTime = 0;
  unscaledDeltaTime = 0;
  timeScale = 1;
  maxDeltaTime = 0.25;

  constructor(public fixedTimeStep = 1 / 60) {}

  private now(): number {
    return typeof performance !== "undefined" ? performance.now() / 1000 : Date.now() / 1000;
  }

  start(): void {
    this.last = this.now();
    this.accumulated = 0;
  }

  tick(): number {
    const now = this.now();
    let raw = now - this.last;
    this.last = now;
    raw = clamp(raw, 0, this.maxDeltaTime);
    this.unscaledDeltaTime = raw;
    this.deltaTime = raw * this.timeScale;
    this.time += this.deltaTime;
    this.accumulated += this.deltaTime;
    return this.deltaTime;
  }

  consumeFixedSteps(): number {
    let steps = 0;
    while (this.accumulated >= this.fixedTimeStep) {
      this.accumulated -= this.fixedTimeStep;
      steps++;
      if (steps > 8) {
        this.accumulated = 0;
        break;
      }
    }
    return steps;
  }

  get interpolationAlpha(): number {
    return clamp(this.accumulated / this.fixedTimeStep, 0, 1);
  }
}

export class FpsCounter {
  private frames = 0;
  private elapsed = 0;
  fps = 0;
  msAvg = 0;

  update(dt: number): void {
    this.frames++;
    this.elapsed += dt;
    this.msAvg = this.msAvg === 0 ? dt * 1000 : this.msAvg * 0.95 + dt * 1000 * 0.05;
    if (this.elapsed >= 0.5) {
      this.fps = this.frames / this.elapsed;
      this.frames = 0;
      this.elapsed = 0;
    }
  }
}
