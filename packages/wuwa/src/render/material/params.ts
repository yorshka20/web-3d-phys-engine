import type { ParamDefinition, ParamSchema } from '@renderer/params/schema';
import { type ParamLayout, paramLayout, paramStructWGSL } from '@renderer/params/layout';
import type { WuwaPresetMaterial } from '../../formats/preset';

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

interface WuwaParam {
  source: Source;
  definition: ParamDefinition;
}

const scalar = (name: string, value: number): WuwaParam => ({
  source: { scalar: name },
  definition: { type: 'f32', default: value },
});
const vector = (name: string, value: readonly number[]): WuwaParam => ({
  source: { vector: name },
  definition: { type: 'vec4', default: value },
});
// A static switch as a 0 / 1 float: the shader blends by it instead of branching
const toggle = (name: string, value = false): WuwaParam => ({
  source: { switch: name },
  definition: { type: 'f32', default: value ? 1 : 0 },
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

  // The lit term: n.l biased by the mask's shadow offset, then smoothstepped about ShadowProcess
  solid_shadow_process: scalar('SolidShadowProcess', 0.2),
  shadow_offset_adjust: scalar('ShadowOffsetAdjustFactor', 1),
  shadow_offset_power: scalar('ShadowOffsetPower', 1),
  mask_shadow_offset_strength: scalar('MaskShadowOffsetStrength', 0),
  shadow_process: scalar('ShadowProcess', 0.5),
  shadow_width: scalar('ShadowWidth', 0.03),
  solid_shadow_strength: scalar('SolidShadowStrength', 1),
  // The ramp: u the biased n.l (held under SolidShadow_RampPosition in occluded texels), v the row
  solid_shadow_ramp_position: scalar('SolidShadow_RampPosition', 0.2),
  ramp_position: scalar('RampPosition', 0.5),
  ramp_int: scalar('RampInt', 0),
  // Face: the SDF threshold's softness
  sdf_smoothness: scalar('SDFSmoothness', 0.02),
  light_emissive_int: scalar('LightEmissiveInt', 0),

  use_normal_map: toggle('UseNormalMap'),
  use_toon_mask: toggle('UseToonMask'),
  use_ramp: toggle('UseRampColor'),
  use_sdf_shadow: toggle('UseSDFShadow'),
  use_toon_specular: toggle('UseToonSpecular'),
  use_main_tex_alpha_emission: toggle('UseMainTexA'),

  // The palette index of the head joint, whose posed frame the SDF face shadow reads the light
  // in; -1: the model's own frame (WuwaMaterialDescriptor.objectFrameJoint)
  object_frame_joint: { source: { derived: true }, definition: { type: 'f32', default: -1 } },
  alpha_cutoff: { source: { derived: true }, definition: { type: 'f32', default: 0 } },
} as const satisfies Record<string, WuwaParam>;

/** The outline hull's block (`WuwaOutlineParams`), from the section's OL_* pass material. */
export const WUWA_OUTLINE_PARAMS = {
  outline_color: vector('OutlineColor', [0, 0, 0, 1]),
  // The stroke is MainTex x OutlineColorTint where UseMainTex is set, OutlineColor elsewhere
  outline_color_tint: vector('OutlineColorTint', [0.45, 0.45, 0.45, 0]),
  outline_width: scalar('OutlineWidth', 0.08),
  outline_max_width: scalar('MaxOutlineWidth', 0.55),
  outline_min_width: scalar('MinWidth', 0.015),
  outline_use_main_tex: toggle('UseMainTex'),
  // Vertex color G scales the width
  outline_use_vertex_green: toggle('UseVertexGreen_OutlineWidth'),
} as const satisfies Record<string, WuwaParam>;

export type WuwaMaterialParamName = keyof typeof WUWA_MATERIAL_PARAMS;
export type WuwaOutlineParamName = keyof typeof WUWA_OUTLINE_PARAMS;
export type WuwaParamValues = Record<string, number | readonly number[]>;

function schemaOf(table: Readonly<Record<string, WuwaParam>>): ParamSchema {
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
