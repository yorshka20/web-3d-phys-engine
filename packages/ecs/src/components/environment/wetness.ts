import { evaluateUnityCurve, type UnityCurve } from '@animation/unityCurve';
import { SmoothedFloat } from './smoothedFloat';

/**
 * How an exposure intensity becomes a wetness (WaterInteractSettings, cooked into
 * `_global/weather.json`): the intensity is the world's rain scale (0..100), the same scale an
 * AnimationEvent's SetWetIntensity carries.
 */
export interface WetnessSettings {
  // Intensity -> the wetness the channel settles at
  maxWetness: UnityCurve;
  // Intensity -> SmoothDamp time toward it, seconds
  drenchSmoothTime: UnityCurve;
  // Seconds after the exposure ends before drying starts, and the drying SmoothDamp time
  dryAfterSeconds: number;
  drySmoothTime: number;
}

/**
 * One wetness channel of a character, as the client's controllers run it (CharUIRainEffectMono,
 * RainController): exposure sets the target from the intensity's curves; the end of the exposure
 * starts a timer, and when it runs out the channel dries toward 0. A new exposure stops the
 * timer. The value is a SmoothedFloat, so the channel approaches its targets exactly as the
 * game's does.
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

  /** CharUIRainEffectMono.SetIsWet: exposed at `intensity`, or the exposure ended. */
  expose(exposed: boolean, intensity: number, settings: WetnessSettings): void {
    if (exposed) {
      this.dryTimer = null;
      this.smoothed.smoothTime = evaluateUnityCurve(settings.drenchSmoothTime, intensity);
      this.smoothed.setTarget(evaluateUnityCurve(settings.maxWetness, intensity), false, true);
    } else if (this.dryTimer === null) {
      this.dryTimer = settings.dryAfterSeconds;
    }
  }

  /** CharUIRainEffectMono.Tick: run the drying timer, then step the value. */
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
