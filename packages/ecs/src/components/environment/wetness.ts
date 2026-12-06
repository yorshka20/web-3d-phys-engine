import type { Curve } from '@animation/curve';
import { SmoothedFloat } from './smoothedFloat';

/**
 * How an exposure intensity becomes a wetness (WaterInteractSettings, cooked into
 * `_global/weather.json`): the intensity is the world's rain scale (0..100), the same scale an
 * AnimationEvent's SetWetIntensity carries.
 */
export interface WetnessSettings {
  // Intensity -> the wetness the channel settles at
  maxWetness: Curve;
  // Intensity -> SmoothDamp time toward it, seconds
  drenchSmoothTime: Curve;
  // Seconds after the exposure ends before drying starts, and the drying SmoothDamp time
  dryAfterSeconds: number;
  drySmoothTime: number;
}

/**
 * One wetness channel of a character: exposure sets the target from the intensity's curves; the end
 * of the exposure starts a timer, and when it runs out the channel dries toward 0. A new exposure
 * stops the timer. The value is a SmoothedFloat, so the channel approaches its targets on a damped
 * curve and settles exactly on them.
 */
export class WetnessChannel {
  readonly smoothed = new SmoothedFloat(0);
  // Seconds until drying starts; null while exposed or already drying
  dryTimer: number | null = null;

  get value(): number {
    return this.smoothed.value;
  }

  reset(): void {
    this.smoothed.reset(0);
    this.dryTimer = null;
  }

  /** Exposed at `intensity`, or the exposure ended. */
  expose(exposed: boolean, intensity: number, settings: WetnessSettings): void {
    if (exposed) {
      this.dryTimer = null;
      this.smoothed.smoothTime = settings.drenchSmoothTime(intensity);
      this.smoothed.setTarget(settings.maxWetness(intensity), false, true);
    } else if (this.dryTimer === null) {
      this.dryTimer = settings.dryAfterSeconds;
    }
  }

  /** Run the drying timer, then step the value. */
  tick(deltaTime: number, settings: WetnessSettings): void {
    if (this.dryTimer !== null && this.dryTimer >= 0) {
      this.dryTimer -= deltaTime;
      if (this.dryTimer <= 0) {
        this.smoothed.smoothTime = settings.drySmoothTime;
        this.smoothed.setTarget(0);
        this.dryTimer = null;
      }
    }
    this.smoothed.update(deltaTime);
  }
}
