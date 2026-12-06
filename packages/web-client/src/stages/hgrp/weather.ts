import { WeatherComponent } from '@ecs/components/environment/WeatherComponent';
import type { WetnessSettings } from '@ecs/components/environment/wetness';
import { World } from '@ecs/core/ecs/World';
import type { UnityCurve } from '@animation/unityCurve';
import {
  CHARACTER_RAIN_TEXTURE_LAYERS,
  type CharacterRainTextures,
  sceneWeather,
} from '@renderer/webGPU/renderer/sceneWeather';
import type { HGRPAssetSet } from '@hgrp/assets/assetSet';

// `_global/weather.json` (scripts/hgrp/weather.mjs): the client's WaterInteractSettings and
// rain presetting, with the texture paths under the hgrp root
export interface HGRPWeatherData {
  characterRainTextureTiling: number;
  rain: WetnessSettings;
  snow: {
    maxAmount: UnityCurve;
    accumulateSmoothTime: UnityCurve;
    meltAfterSeconds: number;
    meltSmoothTime: number;
  };
  textures: Record<keyof CharacterRainTextures | 'snow', string>;
}

const WEATHER_PATH = '_global/weather.json';

// The asset set the weather data and its textures are read from
let source: HGRPAssetSet | undefined;
let loaded: Promise<void> = Promise.resolve();

export function setHGRPWeatherSource(assets: HGRPAssetSet): void {
  source = assets;
}

/** The scene's weather: whether it rains on the characters, how hard, the preview override. */
export function hgrpWeather(world: World): WeatherComponent | undefined {
  return world
    .getEntitiesWithComponents([WeatherComponent])[0]
    ?.getComponent<WeatherComponent>(WeatherComponent.componentName);
}

async function decodeTexture(url: string): Promise<ImageBitmap> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  // The maps are data (normals, masks, thresholds): no color conversion, no premultiply
  return createImageBitmap(await response.blob(), {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  });
}

/** Settles once the weather data and the rain textures are in (or failed to load). */
export function hgrpWeatherLoaded(): Promise<void> {
  return loaded;
}

/**
 * The scene's weather entity, with the WaterInteractSettings once the cooked weather data is
 * read, and the character rain textures handed to the renderer. Without cooked weather data
 * the entity has no settings: the clips' soak events and the rain wet nothing, and only the
 * preview shows the shading.
 */
export function installHGRPWeather(world: World): void {
  const entity = world.createEntity('object');
  entity.setLabel('weather');
  const weather = world.createComponent(WeatherComponent, {}) as WeatherComponent;
  entity.addComponent(weather);
  world.addEntity(entity);
  loaded = loadWeather(weather);
}

async function loadWeather(weather: WeatherComponent): Promise<void> {
  const assets = source;
  const url = assets?.url(WEATHER_PATH);
  if (!assets || !url) {
    console.warn(`[hgrp] ${WEATHER_PATH} is not in the asset manifest: characters stay dry`);
    return;
  }
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    const data = (await response.json()) as HGRPWeatherData;
    weather.settings = data.rain;
    weather.snowSettings = {
      maxWetness: data.snow.maxAmount,
      drenchSmoothTime: data.snow.accumulateSmoothTime,
      dryAfterSeconds: data.snow.meltAfterSeconds,
      drySmoothTime: data.snow.meltSmoothTime,
    };
    sceneWeather.textureTiling = data.characterRainTextureTiling;
    const texture = (key: keyof HGRPWeatherData['textures']) => {
      const textureUrl = assets.url(data.textures[key]);
      if (!textureUrl) throw new Error(`${data.textures[key]} is not in the asset manifest`);
      return decodeTexture(textureUrl);
    };
    const [snow, ...images] = await Promise.all([
      texture('snow'),
      ...CHARACTER_RAIN_TEXTURE_LAYERS.map(texture),
    ]);
    sceneWeather.snowTexture = snow;
    sceneWeather.rainTextures = Object.fromEntries(
      CHARACTER_RAIN_TEXTURE_LAYERS.map((layer, i) => [layer, images[i]]),
    ) as CharacterRainTextures;
  } catch (error) {
    console.warn('[hgrp] weather data not loaded', error);
  }
}
