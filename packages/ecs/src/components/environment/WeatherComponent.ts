import { Component } from '../../core/ecs/Component';
import type { WetnessSettings } from './wetness';

/** Intensities the draws of every exposed character take instead of their own (preview). */
export interface WeatherPreview {
  rain: number;
  wet: number;
  wetGlobal: number;
  snow: number;
  // World height of the waterline the `wet` channel soaks up to
  waterlineY: number;
}

export interface WeatherComponentProps {
  settings?: WetnessSettings;
  snowSettings?: WetnessSettings;
}

/**
 * The weather of the scene, on its environment entity (one per world): whether it rains on the
 * characters and how hard, on the data's rain scale (0..100). `settings` are the
 * WaterInteractSettings that turn an intensity into wetness; without them nothing is wetted by rain
 * or by a clip's SetWetIntensity, and only `preview` shows the shading. `preview` is the character
 * volume's rain preview (charRainEffectPreview*): set, it replaces every character's own
 * intensities in the shader.
 */
export class WeatherComponent extends Component {
  static componentName = 'Weather';

  settings: WetnessSettings | undefined;
  raining = false;
  rainIntensity = 0;
  // The snow, on the same 0..100 scale; `snowSettings` are WaterInteractSettings' snow curves
  // (accumulation for drenching, melting for drying)
  snowSettings: WetnessSettings | undefined;
  snowing = false;
  snowIntensity = 0;
  // Leaves falling through the air (drift fields), on the same 0..100 scale; nothing gets wet
  leavesFalling = false;
  leafIntensity = 0;
  preview: WeatherPreview | undefined = undefined;

  constructor(props: WeatherComponentProps = {}) {
    super(WeatherComponent.componentName);
    this.settings = props.settings;
    this.snowSettings = props.snowSettings;
  }

  recreate(props: WeatherComponentProps = {}): void {
    this.reset();
    this.settings = props.settings;
    this.snowSettings = props.snowSettings;
  }

  reset(): void {
    super.reset();
    this.settings = undefined;
    this.raining = false;
    this.rainIntensity = 0;
    this.snowSettings = undefined;
    this.snowing = false;
    this.snowIntensity = 0;
    this.leavesFalling = false;
    this.leafIntensity = 0;
    this.preview = undefined;
  }
}
