import {
  HGRPLightData,
  LightData,
  LightType,
  PointLightData,
  SpotLightData,
} from '../../frame/types';

// The punctual light rig the HGRP character shading reads: the frame's lights that carry HGRP
// shading inputs (FrameData.scene.lights, `hgrp`) — the game's per-character Character Info
// lights (`lighting.json`, 41-67 per character), which its forward pass walks as
// `_LightDataBuffer_PunctualLightData` (hgrp-decompiled-formulas.md §1.11). Positions are world
// space, and the buffer holds every character's lights at once, each rejected by its own range.
//
// `nprType` selects which of the game's four character-light formulas applies, and `nprParams`
// is that type's parameter row — the light's `m_lightNPRData`, whose meaning per type was
// pinned against the named HGRP fields over the whole roster:
//
//   0 diffuse  (contrast, autoLimit, -, -)          wrap floor, blowout normalization
//   1 ramp     (rampBias, -, -, -)                  n.l bias, no fill floor
//   2 specular (maxRoughness, roughnessBias, metalOnly, -)   adds a highlight only
//   3 rim      (rimWidth, albedoAlpha, -, -)        a rim ring, no specular
//   4 fog      (fogAlpha, falloffFactor, directional, rampBias)  lerps the pixel to its color
//   16         skipped by the character shader entirely (the scene's floor light)
//
// `falloffExponent` is the game's `m_falloffExponent`: < 0 selects the URP curve
// 1/(d^2+1) x (1 - (d/r)^4)^2, >= 0 the exponential (1 - (d/r)^2)^exponent. The range is in the
// assets' metres, as authored: the shading converts the world distance into that space through
// the draw's own model scale, like every other HGRP length.
//
// Module-scoped settings for the same reason as sceneSettings: they are pass-level switches
// that belong to no material and no entity.

export const sceneLights = {
  // Whether the rig is fed to the GPU at all — the stage's switch, so the picture can be
  // compared against the key-light-only lighting the shading was calibrated with.
  enabled: false,
  // Multiplier on every light's color. The game's C# side converts a Unity light's `intensity`
  // into the radiance it writes into the light buffer, and that conversion is not in the rip
  // (guess ledger): 1 means "the intensity is the radiance", as URP's unitless punctual lights
  // work, which is what the `m_falloffExponent < 0` curve above belongs to.
  intensityScale: 1,
  // Per-type switches, for telling the four formulas apart on screen. Rim and fog start off:
  // both wash the showcase picture out.
  types: { diffuse: true, ramp: true, specular: true, rim: false, fog: false },
};

const NPR_TYPE_FOG = 4;

// vec4s per light in the storage buffer; see packSceneLights for the field order.
const LIGHT_VEC4S = 5;
export const SCENE_LIGHT_FLOATS = LIGHT_VEC4S * 4;
export const SCENE_LIGHT_BYTE_SIZE = SCENE_LIGHT_FLOATS * 4;

// The buffer is allocated once at this size: a roster of six characters is around 300 lights.
export const SCENE_LIGHT_CAPACITY = 512;

function typeEnabled(nprType: number): boolean {
  const { types } = sceneLights;
  switch (nprType) {
    case 0:
      return types.diffuse;
    case 1:
      return types.ramp;
    case 2:
      return types.specular;
    case 3:
      return types.rim;
    case 4:
      return types.fog;
    default:
      return false;
  }
}

type PackedLight = (PointLightData | SpotLightData) & { hgrp: HGRPLightData };

// Whether the shading takes the light, under the rig's current switches
function packs(light: LightData): light is PackedLight {
  return (
    sceneLights.enabled &&
    light.hgrp !== undefined &&
    light.type !== LightType.DIRECTIONAL &&
    typeEnabled(light.hgrp.nprType)
  );
}

// How many of `lights` the rig feeds the shading, for the panel's readout
export function countSceneLights(lights: readonly LightData[]): number {
  let count = 0;
  for (const light of lights) if (packs(light)) count++;
  return Math.min(count, SCENE_LIGHT_CAPACITY);
}

// Writes the frame's HGRP lights into `out` and returns how many were written (the count the
// shading loops to, carried in SceneLighting.env_stand_in.w). A group fade (`weight`) scales the
// color and, as the game's light group controller does, a fog light's fog alpha.
export function packSceneLights(out: Float32Array, lights: readonly LightData[]): number {
  let count = 0;
  const scale = sceneLights.intensityScale;
  for (const light of lights) {
    if (count >= SCENE_LIGHT_CAPACITY || !packs(light)) continue;
    const npr = light.hgrp;
    const at = count * SCENE_LIGHT_FLOATS;
    count++;
    const radiance = light.intensity * light.weight * scale;
    out[at + 0] = light.position[0];
    out[at + 1] = light.position[1];
    out[at + 2] = light.position[2];
    out[at + 3] = light.range;
    out[at + 4] = light.color[0] * radiance;
    out[at + 5] = light.color[1] * radiance;
    out[at + 6] = light.color[2] * radiance;
    out[at + 7] = npr.falloffExponent;
    if (light.type === LightType.SPOT) {
      const cosOuter = Math.cos((light.outerCone * Math.PI) / 360);
      const cosInner = Math.cos((light.innerCone * Math.PI) / 360);
      out[at + 8] = light.direction[0];
      out[at + 9] = light.direction[1];
      out[at + 10] = light.direction[2];
      out[at + 11] = cosOuter;
      out[at + 12] = 1 / Math.max(cosInner - cosOuter, 1e-4);
    } else {
      out[at + 8] = 0;
      out[at + 9] = 0;
      out[at + 10] = 0;
      out[at + 11] = 0;
      out[at + 12] = 0;
    }
    out[at + 13] = npr.nprType;
    out[at + 14] = npr.specularIntensity;
    out[at + 15] = light.type === LightType.SPOT ? 1 : 0;
    out[at + 16] =
      npr.nprType === NPR_TYPE_FOG ? npr.nprParams[0] * light.weight : npr.nprParams[0];
    out[at + 17] = npr.nprParams[1];
    out[at + 18] = npr.nprParams[2];
    out[at + 19] = npr.nprParams[3];
  }
  return count;
}
