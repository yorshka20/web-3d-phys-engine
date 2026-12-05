/**
 * The character weather data (task 15): what wets a character and what its wet shading samples.
 * Cooked from the export's `_global/rain/` and `_global/renderpipeline.json` into
 *
 *   _global/weather.json             HGRPWeatherData (packages/web-client/src/stages/hgrp/weatherData.ts)
 *   _global/weather/<texture>.png    the character rain / snow textures, as the export wrote them
 *
 * weather.json carries the WaterInteractSettings the client's wetness controllers read
 * (CharUIRainEffectMono, RainController: intensity -> target wetness and smoothing time, the
 * drying delay and time; the snow counterparts), the triplanar tiling of the character rain
 * textures (HGRainPresettingAsset characterRainTextureTiling, the shader's _CharacterParams10.z)
 * and which texture fills which shader slot. Curves keep Unity's keys (time, value, in / out
 * slope); the engine evaluates them as AnimationCurve.Evaluate does.
 */
import fs from 'node:fs';
import path from 'node:path';

// Shader slot -> the preset field the export names the texture by (resources.json `fields`)
const TEXTURE_FIELDS = {
  rainDrop: 'HGRainPresettingAsset.rainCommonPreSettingParam.characterRainDropTexture',
  rainStreak: 'HGRainPresettingAsset.rainCommonPreSettingParam.characterRainStreakTexture',
  faceDrip: 'HGRainPresettingAsset.rainCommonPreSettingParam.characterRainFaceDripTexture',
  faceDroplet: 'HGRainPresettingAsset.rainCommonPreSettingParam.characterRainFaceDropletTexture',
  snow: 'HGSnowPresettingAsset.snowCommonPreSettingParam.characterSnowTexture',
};

// AnimationCurve's serialized wrap mode of a default curve: clamp on both sides
const CLAMP_WRAP = 2;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function cookCurve(name, curve) {
  if (!curve?.m_Curve?.length) throw new Error(`[weather] ${name}: no keys`);
  if (curve.m_PreInfinity !== CLAMP_WRAP || curve.m_PostInfinity !== CLAMP_WRAP) {
    throw new Error(
      `[weather] ${name}: wrap modes ${curve.m_PreInfinity}/${curve.m_PostInfinity}, only clamp is evaluated`,
    );
  }
  // Weighted tangents would bend the segment differently from the plain Hermite the engine runs
  if (curve.m_Curve.some((key) => key.weightedMode !== 0)) {
    throw new Error(`[weather] ${name}: weighted tangents are not evaluated`);
  }
  return { keys: curve.m_Curve.map((k) => [k.time, k.value, k.inSlope, k.outSlope]) };
}

function presetBlock(renderPipeline, name) {
  const block = renderPipeline.blocks?.[name];
  if (!block) throw new Error(`[weather] renderpipeline.json has no ${name}`);
  return block;
}

export function cookWeather({ src, out }) {
  const rainDir = path.join(src, '_global', 'rain');
  const settings = readJson(path.join(rainDir, 'waterInteract.json')).settings;
  const resources = readJson(path.join(rainDir, 'resources.json')).textures;
  const rainPreset = presetBlock(
    readJson(path.join(src, '_global', 'renderpipeline.json')),
    'HGRainPresettingAsset',
  ).rainCommonPreSettingParam;

  const outDir = path.join(out, '_global', 'weather');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const textures = {};
  for (const [slot, field] of Object.entries(TEXTURE_FIELDS)) {
    const entry = Object.values(resources).find((texture) => texture.fields?.includes(field));
    if (!entry) throw new Error(`[weather] resources.json names no texture for ${field}`);
    // The shading reads them as data (normals, masks, thresholds): linear, never sRGB-decoded
    if (entry.colorSpace !== 'linear') {
      throw new Error(`[weather] ${entry.file}: ${entry.colorSpace}, the shading expects linear`);
    }
    const file = path.basename(entry.file);
    fs.copyFileSync(path.join(rainDir, entry.file), path.join(outDir, file));
    textures[slot] = `_global/weather/${file}`;
  }

  const weather = {
    characterRainTextureTiling: rainPreset.characterRainTextureTiling,
    rain: {
      maxWetness: cookCurve(
        'rainIntensityToMaxWetnessCurve',
        settings.rainIntensityToMaxWetnessCurve,
      ),
      drenchSmoothTime: cookCurve(
        'rainIntensityToDrenchSmoothTimeCurve',
        settings.rainIntensityToDrenchSmoothTimeCurve,
      ),
      dryAfterSeconds: settings.dryDrenchedAfterSeconds,
      drySmoothTime: settings.dryDrenchedSmoothTime,
    },
    snow: {
      maxAmount: cookCurve(
        'snowIntensityToMaxSnowAmountCurve',
        settings.snowIntensityToMaxSnowAmountCurve,
      ),
      accumulateSmoothTime: cookCurve(
        'snowIntensityToAccumulateSmoothTimeCurve',
        settings.snowIntensityToAccumulateSmoothTimeCurve,
      ),
      meltAfterSeconds: settings.meltSnowAfterSeconds,
      meltSmoothTime: settings.meltSnowSmoothTime,
    },
    textures,
  };
  fs.writeFileSync(path.join(out, '_global', 'weather.json'), JSON.stringify(weather, null, 1));
  console.log(
    `[weather] _global/weather.json, ${Object.keys(textures).length} textures (tiling ${weather.characterRainTextureTiling})`,
  );
}
