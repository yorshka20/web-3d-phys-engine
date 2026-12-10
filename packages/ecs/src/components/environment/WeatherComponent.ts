import { Component } from '../../core/ecs/Component';
import type { ParamSchema } from '@renderer/params/schema';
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

const intensity = { type: 'f32', default: 0, min: 0, max: 100, step: 1 } as const;
const share = { type: 'f32', default: 0, min: 0, max: 1, step: 0.01 } as const;

/** The weather's fields a user sets, as controls: rain and snow and how hard. */
export const WEATHER_PARAMS = {
  raining: { type: 'bool', default: false },
  rainIntensity: intensity,
  snowing: { type: 'bool', default: false },
  snowIntensity: intensity,
} as const satisfies ParamSchema;

/** The preview's fields (WeatherPreview), as controls. */
export const WEATHER_PREVIEW_PARAMS = {
  rain: { ...share, default: 1 },
  wetGlobal: { ...share, default: 1, label: 'wetness' },
  wet: { ...share, label: 'soak' },
  waterlineY: { type: 'f32', default: 0, min: -2, max: 10, step: 0.05, label: 'waterline' },
  snow: share,
} as const satisfies ParamSchema;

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
  // Leaves falling (the prop emitters, PropEmitterSystem, at their own rates); nothing gets wet
  leavesFalling = false;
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
    this.preview = undefined;
  }
}
