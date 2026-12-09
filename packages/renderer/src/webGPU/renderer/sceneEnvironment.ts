import type { EquirectImage } from '../../assets/hdr';

export type EnvironmentSource = 'hdri' | 'procedural';

type Rgb = [number, number, number];

// The procedural source's parameters (shaders/lighting/procedural_sky.wgsl), linear colours;
// its sun is the key light (sceneSettings.lightDirection)
export interface ProceduralSkyParams {
  zenith: Rgb;
  horizon: Rgb;
  ground: Rgb;
  // Degrees below the horizon over which the ground takes over
  groundFade: number;
  // The disc's radiance relative to the sky, and its angular diameter in degrees
  sunColor: Rgb;
  sunSize: number;
  // How tight the glow around the sun is: the exponent of its cosine falloff
  sunGlow: number;
}

/**
 * The environment the HGRP shading reflects and is ambient-lit by, in place of the authored
 * character cubemap (`_CharMaxCubemap`) and irradiance-volume probe, neither of which the export
 * carries (hgrp-shading-model §1.4 / §1.10). EnvironmentBakePass rebakes the IBL
 * cubemap and the probe's spherical harmonics whenever the effective source changes; nothing
 * is baked per frame.
 *
 * The source supplies the environment's SHAPE — which directions are bright, their color, what a
 * smooth surface reflects. Its level does not come from the image: the shading scales the whole
 * environment so the probe path's ambient intensity equals sceneSettings.ambientIntensity (the
 * authored scenes take that level from the scene's probe, which differs per scene and is unknown).
 */
export const sceneEnvironment = {
  source: 'hdri' as EnvironmentSource,
  // The decoded HDRI; until one is set the procedural sky stands in
  hdri: undefined as EquirectImage | undefined,
  // Rotation of the environment about the world up axis, degrees
  yaw: 0,
  procedural: {
    zenith: [0.3, 0.45, 0.8],
    horizon: [0.8, 0.84, 0.9],
    ground: [0.22, 0.2, 0.18],
    groundFade: 8.6,
    sunColor: [40, 36.8, 32],
    sunSize: 1,
    sunGlow: 8,
  } as ProceduralSkyParams,
  // Whether the environment is drawn behind the scene (passes/SkyStage.ts) in place of
  // sceneSettings.clearColor
  background: false,
};

/** The source the bake should hold now: the HDRI once one is loaded, else the procedural sky. */
export function effectiveEnvironmentSource(): EnvironmentSource {
  return sceneEnvironment.source === 'hdri' && sceneEnvironment.hdri ? 'hdri' : 'procedural';
}

// SkyStage's sky_uniforms and the bake's ProceduralSky are both this struct
export const PROCEDURAL_SKY_FLOATS = 20;

/** The procedural sky's parameters as struct ProceduralSky lays them out. */
export function packProceduralSky(
  sunDirection: readonly [number, number, number],
  out: Float32Array = new Float32Array(PROCEDURAL_SKY_FLOATS),
): Float32Array {
  const p = sceneEnvironment.procedural;
  const radius = ((p.sunSize / 2) * Math.PI) / 180;
  out.set([...sunDirection, Math.cos(radius)], 0);
  out.set([...p.sunColor, p.sunGlow], 4);
  out.set([...p.zenith, 0], 8);
  out.set([...p.horizon, 0], 12);
  out.set([...p.ground, (p.groundFade * Math.PI) / 180], 16);
  return out;
}
