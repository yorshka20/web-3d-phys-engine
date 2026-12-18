import { paramDefaults, type ParamSchema } from '@renderer/params/schema';

// The values the shader dump does not hold, the same for every wuwa material: the deferred toon
// pass's light inputs (a global pass, absent from the dump; read from the WWToon capture of the
// 2.4.0 frame, cb1[260..262], key light normalised to 1) and the outline's width unit. Declared
// once: the material blocks take these definitions as their fields (params.ts), the binder writes
// the live values on every frame and the inspector derives its controls from the schema, so a
// value tuned against a game screenshot shows on the next frame.
export const WUWA_CALIBRATION = {
  // GlobalCharacterAmbientColor / the key light: 0.339 0.384 0.487 under 0.92
  character_ambient: { type: 'color', default: [0.368, 0.417, 0.529], label: 'characterAmbient' },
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
