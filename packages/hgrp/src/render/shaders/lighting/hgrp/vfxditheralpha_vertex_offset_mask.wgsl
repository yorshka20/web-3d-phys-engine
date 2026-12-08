// The vertex offset mask of VFXDitherAlpha and VFXDitherAlphaNoLighting (_USE_VERTOFFSETMASK;
// render/material/subsystems.ts ditherVertexOffsetMask): _OffsetMaskTex.r scales the push by up to
// _OffsetMaskPower / 5, as VFXBaseV2's.
fn hgrp_vfxditheralpha_vertex_offset_mask(uv: vec2<f32>, custom1_y: f32) -> f32 {
    let p = hgrp_vfxditheralpha;
    let m = p.offset_mask_power * 0.2;
    return m * textureSampleLevel(
        offset_mask_tex,
        offset_mask_tex_sampler,
        hgrp_vfx_offset_uv(uv, p.offset_mask_st, p.offset_mask_speed, custom1_y),
        0.0,
    ).x - m + 1.0;
}
