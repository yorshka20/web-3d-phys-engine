import { paramDefaults, type ParamSchema } from '@renderer/params/schema';

// The values the shader dump does not hold, the same for every wuwa material: the deferred toon
// pass's light inputs (View cb1[261..262] in 2.4.0, written from the SkyLight's Kuro character
// fields; the character screen's values, wuwa kb design/render-pipeline/lighting.md §3.1, §7.3)
// and the outline's width unit. Declared
// once: the material blocks take these definitions as their fields (params.ts), the binder writes
// the live values on every frame and the inspector derives its controls from the schema, so a
// value tuned against a game screenshot shows on the next frame.
export const WUWA_CALIBRATION = {
  // C_lit, KuroCharacterMainLightColor: not serialised, the 2.4.0 capture's value; the scene's
  // key light color scales it
  character_light: { type: 'color', default: [0.922, 0.921, 0.895], label: 'characterLight' },
  // C_rim, KuroCharacterRimColor of the character screen (UI_SKY2): HDR and blue, so a vector
  // and not a colour, whose picker holds [0, 1]
  character_rim: {
    type: 'vec3',
    default: [2.6, 3.45464, 4.0],
    min: 0,
    max: 8,
    step: 0.01,
    label: 'characterRim',
  },
  // C_amb, KuroCharacterAmbientColor of the character screen (UI_SKY2)
  character_ambient: { type: 'color', default: [0.3, 0.405086, 0.5], label: 'characterAmbient' },
  ambient_intensity: {
    type: 'f32',
    default: 1,
    min: 0,
    max: 2,
    step: 0.01,
    label: 'ambientIntensity',
  },
  // cb1[260].x x 0.5: the key light's share through the shadow color on the shadow side
  shadow_light_share: {
    type: 'f32',
    default: 0.5,
    min: 0,
    max: 1,
    step: 0.01,
    label: 'shadowLightShare',
  },
  outline_unit: {
    type: 'f32',
    default: 0.025,
    min: 0,
    max: 0.1,
    step: 0.001,
    label: 'outlineUnit',
  },
} as const satisfies ParamSchema;

export type WuwaCalibrationName = keyof typeof WUWA_CALIBRATION;

/** The live calibration values; the inspector writes them, the binder reads them every frame. */
export const wuwaCalibration: Record<WuwaCalibrationName, number | readonly number[]> =
  paramDefaults(WUWA_CALIBRATION) as Record<WuwaCalibrationName, number | readonly number[]>;

export function resetWuwaCalibration(): void {
  Object.assign(wuwaCalibration, paramDefaults(WUWA_CALIBRATION));
}
