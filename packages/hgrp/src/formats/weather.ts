import type { WetnessSettings } from '@ecs/components/environment/wetness';
import type { CharacterRainTextures } from '@renderer/webGPU/renderer/sceneWeather';
import { curveFromKeys, type UnityCurveKeys } from './curve';

export const HGRP_WEATHER_PATH = '_global/weather.json';

// `_global/weather.json` (scripts/hgrp/weather.mjs): the client's WaterInteractSettings and
// rain presetting, with the texture paths under the hgrp root
export interface HGRPWeatherData {
  characterRainTextureTiling: number;
  rain: {
    maxWetness: UnityCurveKeys;
    drenchSmoothTime: UnityCurveKeys;
    dryAfterSeconds: number;
    drySmoothTime: number;
  };
  snow: {
    maxAmount: UnityCurveKeys;
    accumulateSmoothTime: UnityCurveKeys;
    meltAfterSeconds: number;
    meltSmoothTime: number;
  };
  textures: Record<keyof CharacterRainTextures | 'snow', string>;
}

/** How the rain soaks a character. */
export function hgrpRainWetness({ rain }: HGRPWeatherData): WetnessSettings {
  return {
    maxWetness: curveFromKeys(rain.maxWetness, 'weather rain.maxWetness'),
    drenchSmoothTime: curveFromKeys(rain.drenchSmoothTime, 'weather rain.drenchSmoothTime'),
    dryAfterSeconds: rain.dryAfterSeconds,
    drySmoothTime: rain.drySmoothTime,
  };
}

/** How snow settles on a character: accumulating is its drenching, melting its drying. */
export function hgrpSnowWetness({ snow }: HGRPWeatherData): WetnessSettings {
  return {
    maxWetness: curveFromKeys(snow.maxAmount, 'weather snow.maxAmount'),
    drenchSmoothTime: curveFromKeys(snow.accumulateSmoothTime, 'weather snow.accumulateSmoothTime'),
    dryAfterSeconds: snow.meltAfterSeconds,
    drySmoothTime: snow.meltSmoothTime,
  };
}
