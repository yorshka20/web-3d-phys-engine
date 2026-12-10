import { layoutUniformStruct, UniformStructLayout } from '@renderer/material/uniformStruct';
import type { HGRPMaterialDescriptor, HGRPShaderVariant } from './descriptor';
import {
  HGRP_MATERIAL_PARAMS,
  HGRP_OVERLAY_SHADOW_PARAMS,
  HGRP_VFX_PARAMS,
  HGRP_VFXADVANCE_PARAMS,
  HGRP_VFXBASE_PARAMS,
  HGRP_LITEFFECT_PARAMS,
  HGRP_VFXDITHERALPHA_PARAMS,
  HGRP_VFXICE_PARAMS,
  HGRP_VFXRADIALBLUR_PARAMS,
  HGRP_VFXREFRACT_PARAMS,
  HGRP_VFXWATER_PARAMS,
  HGRP_VFXCHARACTEROUTLINE_PARAMS,
  HGRP_VFXCHARACTERGROWING_PARAMS,
  HGRP_LEAF_PARAMS,
  HGRP_FOGSIMPLE_PARAMS,
  HGRP_VFXFAKEVOLUMEFOG_PARAMS,
  HGRP_VFXSMOKESIXWAY_PARAMS,
  HGRP_VFXDECAL_PARAMS,
  hgrpParamsStructForVariant,
} from './params';
import { HGRPParamsStruct, HGRPUniformField, writeHGRPColorParam } from './primitives';

// Byte layouts of the uniform structs and the packer that fills them from a descriptor.
// Offsets come from the WGSL alignment rules applied to the field tables (uniformStruct.ts),
// so the CPU side and the generated WGSL struct agree by construction.

export type HGRPParamsLayout = UniformStructLayout<HGRPUniformField> & {
  uniformVar: string;
  // Path the generated struct declaration is registered under in shaderFragmentRegistry
  fragmentPath: string;
};

function layoutParams(struct: HGRPParamsStruct, fragmentPath: string): HGRPParamsLayout {
  return {
    ...layoutUniformStruct(struct.structName, struct.fields, struct.header),
    uniformVar: struct.uniformVar,
    fragmentPath,
  };
}

export const HGRP_MATERIAL_PARAMS_LAYOUT = layoutParams(
  HGRP_MATERIAL_PARAMS,
  'generated/hgrp_material_params.wgsl',
);

export const HGRP_VFX_PARAMS_LAYOUT = layoutParams(
  HGRP_VFX_PARAMS,
  'generated/hgrp_vfx_params.wgsl',
);

export const HGRP_VFXBASE_PARAMS_LAYOUT = layoutParams(
  HGRP_VFXBASE_PARAMS,
  'generated/hgrp_vfxbase_params.wgsl',
);

export const HGRP_VFXICE_PARAMS_LAYOUT = layoutParams(
  HGRP_VFXICE_PARAMS,
  'generated/hgrp_vfxice_params.wgsl',
);

export const HGRP_VFXREFRACT_PARAMS_LAYOUT = layoutParams(
  HGRP_VFXREFRACT_PARAMS,
  'generated/hgrp_vfxrefract_params.wgsl',
);

export const HGRP_VFXRADIALBLUR_PARAMS_LAYOUT = layoutParams(
  HGRP_VFXRADIALBLUR_PARAMS,
  'generated/hgrp_vfxradialblur_params.wgsl',
);

export const HGRP_VFXDITHERALPHA_PARAMS_LAYOUT = layoutParams(
  HGRP_VFXDITHERALPHA_PARAMS,
  'generated/hgrp_vfxditheralpha_params.wgsl',
);

export const HGRP_LITEFFECT_PARAMS_LAYOUT = layoutParams(
  HGRP_LITEFFECT_PARAMS,
  'generated/hgrp_liteffect_params.wgsl',
);

export const HGRP_VFXWATER_PARAMS_LAYOUT = layoutParams(
  HGRP_VFXWATER_PARAMS,
  'generated/hgrp_vfxwater_params.wgsl',
);

export const HGRP_OVERLAY_SHADOW_PARAMS_LAYOUT = layoutParams(
  HGRP_OVERLAY_SHADOW_PARAMS,
  'generated/hgrp_overlay_shadow_params.wgsl',
);

export const HGRP_VFXADVANCE_PARAMS_LAYOUT = layoutParams(
  HGRP_VFXADVANCE_PARAMS,
  'generated/hgrp_vfxadvance_params.wgsl',
);

export const HGRP_VFXCHARACTEROUTLINE_PARAMS_LAYOUT = layoutParams(
  HGRP_VFXCHARACTEROUTLINE_PARAMS,
  'generated/hgrp_vfxcharacteroutline_params.wgsl',
);

export const HGRP_VFXCHARACTERGROWING_PARAMS_LAYOUT = layoutParams(
  HGRP_VFXCHARACTERGROWING_PARAMS,
  'generated/hgrp_vfxcharactergrowing_params.wgsl',
);

export const HGRP_VFXDECAL_PARAMS_LAYOUT = layoutParams(
  HGRP_VFXDECAL_PARAMS,
  'generated/hgrp_vfxdecal_params.wgsl',
);

export const HGRP_LEAF_PARAMS_LAYOUT = layoutParams(
  HGRP_LEAF_PARAMS,
  'generated/hgrp_leaf_params.wgsl',
);

export const HGRP_FOGSIMPLE_PARAMS_LAYOUT = layoutParams(
  HGRP_FOGSIMPLE_PARAMS,
  'generated/hgrp_fogsimple_params.wgsl',
);

export const HGRP_VFXFAKEVOLUMEFOG_PARAMS_LAYOUT = layoutParams(
  HGRP_VFXFAKEVOLUMEFOG_PARAMS,
  'generated/hgrp_vfxfakevolumefog_params.wgsl',
);

export const HGRP_VFXSMOKESIXWAY_PARAMS_LAYOUT = layoutParams(
  HGRP_VFXSMOKESIXWAY_PARAMS,
  'generated/hgrp_vfxsmokesixway_params.wgsl',
);

const LAYOUT_BY_STRUCT = new Map<HGRPParamsStruct, HGRPParamsLayout>([
  [HGRP_MATERIAL_PARAMS, HGRP_MATERIAL_PARAMS_LAYOUT],
  [HGRP_VFX_PARAMS, HGRP_VFX_PARAMS_LAYOUT],
  [HGRP_VFXBASE_PARAMS, HGRP_VFXBASE_PARAMS_LAYOUT],
  [HGRP_VFXICE_PARAMS, HGRP_VFXICE_PARAMS_LAYOUT],
  [HGRP_VFXREFRACT_PARAMS, HGRP_VFXREFRACT_PARAMS_LAYOUT],
  [HGRP_VFXRADIALBLUR_PARAMS, HGRP_VFXRADIALBLUR_PARAMS_LAYOUT],
  [HGRP_VFXDITHERALPHA_PARAMS, HGRP_VFXDITHERALPHA_PARAMS_LAYOUT],
  [HGRP_LITEFFECT_PARAMS, HGRP_LITEFFECT_PARAMS_LAYOUT],
  [HGRP_VFXWATER_PARAMS, HGRP_VFXWATER_PARAMS_LAYOUT],
  [HGRP_OVERLAY_SHADOW_PARAMS, HGRP_OVERLAY_SHADOW_PARAMS_LAYOUT],
  [HGRP_VFXADVANCE_PARAMS, HGRP_VFXADVANCE_PARAMS_LAYOUT],
  [HGRP_VFXCHARACTEROUTLINE_PARAMS, HGRP_VFXCHARACTEROUTLINE_PARAMS_LAYOUT],
  [HGRP_VFXCHARACTERGROWING_PARAMS, HGRP_VFXCHARACTERGROWING_PARAMS_LAYOUT],
  [HGRP_VFXDECAL_PARAMS, HGRP_VFXDECAL_PARAMS_LAYOUT],
  [HGRP_LEAF_PARAMS, HGRP_LEAF_PARAMS_LAYOUT],
  [HGRP_FOGSIMPLE_PARAMS, HGRP_FOGSIMPLE_PARAMS_LAYOUT],
  [HGRP_VFXFAKEVOLUMEFOG_PARAMS, HGRP_VFXFAKEVOLUMEFOG_PARAMS_LAYOUT],
  [HGRP_VFXSMOKESIXWAY_PARAMS, HGRP_VFXSMOKESIXWAY_PARAMS_LAYOUT],
]);

export const HGRP_PARAMS_LAYOUTS: readonly HGRPParamsLayout[] = Array.from(
  LAYOUT_BY_STRUCT.values(),
);

export function hgrpParamsLayoutForVariant(variant: HGRPShaderVariant): HGRPParamsLayout {
  return LAYOUT_BY_STRUCT.get(hgrpParamsStructForVariant(variant))!;
}

// Pack a material's params into the struct's byte layout (the buffer the shader reads at
// group 2 binding 0), the first byteSize / 4 floats of `out`. Bytes not covered by a field are
// alignment padding and are zero.
export function packHGRPParams(
  layout: HGRPParamsLayout,
  material: HGRPMaterialDescriptor,
  out = new Float32Array(layout.byteSize / 4),
): Float32Array {
  out.fill(0, 0, layout.byteSize / 4);
  for (const field of layout.fields) {
    const index = field.offset / 4;
    const param = field.params[0];
    if (!field.pack) {
      // readHGRPParam, written in place
      if (param.kind === 'float') out[index] = material.floats[param.key] ?? param.default;
      else writeHGRPColorParam(out, index, param, material.colors[param.key] ?? param.default);
      continue;
    }
    const value = field.pack(material);
    if (typeof value === 'number') {
      out[index] = value;
    } else {
      out.set(value, index);
    }
  }
  return out;
}
