import type { RenderEnvironmentEffect } from '@renderer/frame/types';
import { Component } from '../../core/ecs/Component';
import { WetnessChannel } from './wetness';

/**
 * A character the weather reaches: its wetness channels, run by WeatherExposureSystem as the
 * client's per-entity controllers run them, and the intensities its draws carry this frame
 * (`effect`, the client's EntityRenderHelper custom per-draw data). `rain` follows the scene's
 * rain (RainController), `wetGlobal` a whole-body soak (CharUIRainEffectMono: a clip's
 * SetWetIntensity event), `snow` the scene's snow (SnowController: it builds up and melts like
 * a soak). The waterline soak (`wet` up to `waterlineY`, the client's WaterController) has no
 * source in the viewer; only the weather preview sets it.
 */
export class WeatherExposureComponent extends Component {
  static componentName = 'WeatherExposure';

  readonly rain = new WetnessChannel();
  readonly wetGlobal = new WetnessChannel();
  readonly snow = new WetnessChannel();
  // Whether the scene's rain / snow reached the character as of the last frame
  rainExposed = false;
  snowExposed = false;
  readonly effect: RenderEnvironmentEffect = {
    rain: 0,
    wet: 0,
    wetGlobal: 0,
    snow: 0,
    waterlineY: 0,
  };

  constructor() {
    super(WeatherExposureComponent.componentName);
  }

  recreate(): void {
    this.reset();
  }

  reset(): void {
    super.reset();
    this.rain.reset();
    this.wetGlobal.reset();
    this.snow.reset();
    this.rainExposed = false;
    this.snowExposed = false;
    Object.assign(this.effect, { rain: 0, wet: 0, wetGlobal: 0, snow: 0, waterlineY: 0 });
  }
}
