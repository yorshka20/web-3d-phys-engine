import type { ParamDefinition, ParamSchema } from '@renderer/params/schema';
import { type ParamLayout, paramLayout, paramStructWGSL } from '@renderer/params/layout';
import type { WuwaPresetMaterial } from '../../formats/preset';
import { WUWA_CALIBRATION, type WuwaCalibrationName } from '../calibration';

// The material uniform blocks of the family, declared once: each field names the WGSL member, the
// cooked value it comes from (a float, color or static switch of the slot's preset material, by
// its UE name) and its type and default. The WGSL struct, the packer and the values a cooked material yields
// all derive from these tables (paramLayout), so they cannot drift. The meaning of every field,
// read from the 3.6 shader dump, is the kb's design/wuwa-assets/material-contract.md.

type Source =
  | { scalar: string }
  | { vector: string }
  | { switch: string }
  // Set by the family itself, not read from the cooked material
  | { derived: true };

export interface WuwaParam {
  source: Source;
  definition: ParamDefinition;
}

export const scalar = (name: string, value: number): WuwaParam => ({
  source: { scalar: name },
  definition: { type: 'f32', default: value },
});
export const vector = (name: string, value: readonly number[]): WuwaParam => ({
  source: { vector: name },
  definition: { type: 'vec4', default: value },
});
// A static switch as a 0 / 1 float: the shader blends by it instead of branching
export const toggle = (name: string, value = false): WuwaParam => ({
  source: { switch: name },
  definition: { type: 'f32', default: value ? 1 : 0 },
});
// A value of the calibration block (render/calibration.ts), the same for every material
const calibrated = (name: WuwaCalibrationName): WuwaParam => ({
  source: { derived: true },
  definition: WUWA_CALIBRATION[name],
});

/** The main pass's block (`WuwaMaterialParams`, group 2 binding 0). */
export const WUWA_MATERIAL_PARAMS = {
  // Base color: MainTex x BaseColorTint, tinted toward SkinColor on skin
  base_color_tint: vector('BaseColorTint', [1, 1, 1, 1]),
  skin_color: vector('SkinColor', [1, 1, 1, 1]),
  // Shadow color: SubsurfaceColor (SkinSubsurfaceColor on skin), pulled toward the ramp by RampInt
  subsurface_color: vector('SubsurfaceColor', [0.5, 0.5, 0.5, 0]),
  skin_subsurface_color: vector('SkinSubsurfaceColor', [0.75, 0.66, 0.6, 1]),
  emission_color: vector('EmissionColor', [0, 0, 0, 0]),
  // Eye: the iris' shade and the highlight (rgb, w intensity)
  eye_shadow_color: vector('ShadowColor', [0.6, 0.6, 0.6, 0]),
  height_light_color: vector('HeightLightColor', [0, 0, 0, 1]),

  normal_strength: scalar('NormalStrength', 1),
  // Skin: the vertex color band (UseSkinMask) or DefaultSkinFactor
  use_skin_mask: toggle('UseSkinMask'),
  default_skin_factor: scalar('DefaultSkinFactor', 0),
  spec_strength: scalar('SpecStrength', 0),
  shadow_color_dark: scalar('AniSwitch_ShadowColorDark', 1),
  shadow_color_bright: scalar('AniSwitch_ShadowColorBright', 1),
  desaturation: scalar('Desaturation', 0),
  // The emission mask MainTex.a x OpacityIntensity, decoded above DecodeSpecThreshold
  decode_spec_threshold: scalar('DecodeSpecThreshold', 0.9),
  opacity_intensity: scalar('OpacityIntensity', 1),

  // The lit term: n.l biased by the mask's shadow offset, then smoothstepped about ShadowProcess
  solid_shadow_process: scalar('SolidShadowProcess', 0.2),
  shadow_offset_adjust: scalar('ShadowOffsetAdjustFactor', 1),
  shadow_offset_power: scalar('ShadowOffsetPower', 1),
  mask_shadow_offset_strength: scalar('MaskShadowOffsetStrength', 0),
  shadow_process: scalar('ShadowProcess', 0.5),
  shadow_width: scalar('ShadowWidth', 0.03),
  solid_shadow_strength: scalar('SolidShadowStrength', 1),
  // The occlusion's top band that still takes the lit edge
  solid_shadow_width: scalar('SolidShadowWidth', 0.1),
  // The ramp: u the biased n.l (held under SolidShadow_RampPosition in occluded texels), v the row
  solid_shadow_ramp_position: scalar('SolidShadow_RampPosition', 0.2),
  ramp_position: scalar('RampPosition', 0.5),
  ramp_int: scalar('RampInt', 0),
  // Face: the SDF threshold's softness
  sdf_smoothness: scalar('SDFSmoothness', 0.02),
  light_emissive_int: scalar('LightEmissiveInt', 0),
  // The screen-space rim's width (GBuffer RT6.x, read by the deferred toon pass); 0 draws none
  toon_rim_width: scalar('ToonRimWidth', 0.03),

  use_normal_map: toggle('UseNormalMap'),
  use_toon_mask: toggle('UseToonMask'),
  // Skin is read from TypeMask.x instead of vertex color R
  use_type_mask: toggle('UseTypeMask'),
  use_ramp: toggle('UseRampColor'),
  use_sdf_shadow: toggle('UseSDFShadow'),
  use_toon_specular: toggle('UseToonSpecular'),
  use_main_tex_alpha_emission: toggle('UseMainTexA'),

  // M_Char_Com's PBR block (UsePBR): Normal_Roughness_Metallic.z metal (a metal from 0.85),
  // .w roughness; a toon Blinn specular of SpecularPower (MetalSpecularPower on metal), the
  // EnvBRDF through the matcap (MatCapInt; MetalMatCapInt lit, MetalMatCapBack in the shade),
  // weighed by PBRRateIntensity; a metal's specular glows by MetalEmissionStrength
  use_pbr: toggle('UsePBR'),
  // The TypeMask band [0.5, 0.9] takes no PBR
  use_pbr_mask: toggle('使用PBRMask'),
  metallic_intensity: scalar('MetallicIntensity_Debug', 1),
  roughness_intensity: scalar('RoughnessIntensity_Debug', 1),
  specular_power: scalar('SpecularPower', 15),
  metal_specular_power: scalar('MetalSpecularPower', 20),
  pbr_rate: scalar('PBRRateIntensity', 1),
  matcap_int: scalar('MatCapInt', 1),
  metal_matcap_int: scalar('MetalMatCapInt', 5),
  metal_matcap_back: scalar('MetalMatCapBack', 4),
  metal_emission_strength: scalar('MetalEmissionStrength', 2),
  // The breathing of the emission above EmissionBreathThreshold (UseBreathLight)
  use_breath_light: toggle('UseBreathLight'),
  emission_strength: scalar('EmissionStrength', 1),
  emission_breath_threshold: scalar('EmissionBreathThreshold', 0.9),
  breathe_strength: scalar('BreatheStrength', 2),
  breathe_frequency: scalar('BreatheFrequency', 0),
  breathe_proportion: scalar('BreathePropotion', 0.5),

  // Glass (M_Char_BlurTransLucentGlass): the opacity is MainTex.a x OpacityIntensity or, where
  // more, GlassOpacity plus a fifth of the edge, the fresnel term smoothstepped from
  // FresnelMaskOffset over FresnelMaskWidth (narrowed by Thickness x vertex alpha)
  glass_opacity: scalar('GlassOpacity', 0.1),
  fresnel_mask_offset: scalar('FresnelMaskOffset', 0.2),
  fresnel_mask_width: scalar('FresnelMaskWidth', 1),
  glass_thickness: scalar('Thickness', 0),

  // The palette index of the head joint, whose posed frame the SDF face shadow reads the light
  // in; -1: the model's own frame (WuwaMaterialDescriptor.objectFrameJoint)
  object_frame_joint: { source: { derived: true }, definition: { type: 'f32', default: -1 } },
  alpha_cutoff: { source: { derived: true }, definition: { type: 'f32', default: 0 } },

  // The deferred combine's lights (calibration block)
  character_light: calibrated('character_light'),
  character_rim: calibrated('character_rim'),
  character_ambient: calibrated('character_ambient'),
  ambient_intensity: calibrated('ambient_intensity'),
  shadow_light_share: calibrated('shadow_light_share'),
} as const satisfies Record<string, WuwaParam>;

/** The outline hull's block (`WuwaOutlineParams`), from the section's OL_* pass material. */
export const WUWA_OUTLINE_PARAMS = {
  outline_color: vector('OutlineColor', [0, 0, 0, 1]),
  // The stroke is MainTex x OutlineColorTint where UseMainTex is set, OutlineColor elsewhere
  outline_color_tint: vector('OutlineColorTint', [0.45, 0.45, 0.45, 0]),
  // The hull's world thickness: OutlineClipWidth (centimetres before the shader's 0.136414),
  // scaled by vertex color G from VertexGMinWidthFactor up (UseVertexGreen_OutlineWidth)
  outline_clip_width: scalar('OutlineClipWidth', 0.7),
  outline_vertex_g_min: scalar('VertexGMinWidthFactor', 0),
  // The pixel floor: a stroke under OutlineHoldDistance x 0.1 floor pixels keeps its own width,
  // a wider one is held at least a floor wide, and at most OutlineMax floors with UseOutlineMax
  outline_hold_distance: scalar('OutlineHoldDistance', 0.5),
  outline_max: scalar('OutlineMax', 1),
  outline_use_max: toggle('UseOutlineMax'),
  outline_use_main_tex: toggle('UseMainTex'),
  // Vertex color G scales the width
  outline_use_vertex_green: toggle('UseVertexGreen_OutlineWidth'),
  outline_pixel_scale: calibrated('outline_pixel_scale'),
  character_ambient: calibrated('character_ambient'),
  ambient_intensity: calibrated('ambient_intensity'),
  // Vertex color B pushes the hull back along the view ray by B x InnerOutlineMulti x
  // InnerOutlineOffset centimetres, sinking it behind the surface in front: the strokes inside
  // the silhouette (UseVertexColorB_InnerOutline)
  outline_use_inner: toggle('UseVertexColorB_InnerOutline'),
  inner_outline_multi: scalar('InnerOutlineMulti', 0),
  inner_outline_offset: scalar('InnerOutlineOffset', 0),
} as const satisfies Record<string, WuwaParam>;

export type WuwaMaterialParamName = keyof typeof WUWA_MATERIAL_PARAMS;
export type WuwaOutlineParamName = keyof typeof WUWA_OUTLINE_PARAMS;
export type WuwaParamValues = Record<string, number | readonly number[]>;

export function schemaOf(table: Readonly<Record<string, WuwaParam>>): ParamSchema {
  return Object.fromEntries(
    Object.entries(table).map(([name, { definition }]) => [name, definition]),
  );
}

export const WUWA_MATERIAL_LAYOUT: ParamLayout = paramLayout(schemaOf(WUWA_MATERIAL_PARAMS));
export const WUWA_OUTLINE_LAYOUT: ParamLayout = paramLayout(schemaOf(WUWA_OUTLINE_PARAMS));

/** The structs as WGSL, spliced in as the generated fragment generated/wuwa_params.wgsl. */
export function wuwaParamsWgsl(): string {
  return [
    '// Generated from render/material/params.ts: do not edit',
    paramStructWGSL('WuwaMaterialParams', WUWA_MATERIAL_LAYOUT),
    '',
    paramStructWGSL('WuwaOutlineParams', WUWA_OUTLINE_LAYOUT),
    '',
  ].join('\n');
}

/**
 * The values a preset material yields for a table. The cook resolves floats and colors over the
 * base material's defaults, so a value the material lacks is one its base does not have (an eye
 * material has no SkinColor) and keeps the table's default; so does a static switch the chain
 * leaves at its base's default, which the cook does not carry.
 */
export function wuwaParamValues(
  table: Readonly<Record<string, WuwaParam>>,
  material: WuwaPresetMaterial | undefined,
): WuwaParamValues {
  const values: WuwaParamValues = {};
  if (!material) return values;
  for (const [name, { source }] of Object.entries(table)) {
    if ('scalar' in source) {
      const value = material.floats[source.scalar];
      if (value !== undefined) values[name] = value;
    } else if ('vector' in source) {
      const value = material.colors[source.vector];
      if (value !== undefined) values[name] = value;
    } else if ('switch' in source) {
      if (material.keywords?.includes(source.switch)) values[name] = 1;
      else if (material.keywordsOff?.includes(source.switch)) values[name] = 0;
    }
  }
  return values;
}
