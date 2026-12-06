import type { EquirectImage } from '../../assets/hdr';

export type EnvironmentSource = 'hdri' | 'procedural';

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
};

/** The source the bake should hold now: the HDRI once one is loaded, else the procedural sky. */
export function effectiveEnvironmentSource(): EnvironmentSource {
  return sceneEnvironment.source === 'hdri' && sceneEnvironment.hdri ? 'hdri' : 'procedural';
}
