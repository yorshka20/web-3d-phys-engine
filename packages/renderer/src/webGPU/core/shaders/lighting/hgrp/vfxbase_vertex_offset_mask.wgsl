// VFXBaseV2 vertex offset mask (_USE_VERTOFFSETMASK, dump variant b1495; material/hgrp/
// subsystems.ts vertexOffsetMask): _OffsetMaskTex.r scales the push by up to _OffsetMaskPower/5.
fn hgrp_vfxbase_vertex_offset_mask(uv: vec2<f32>, custom1_y: f32) -> f32 {
    let p = hgrp_vfxbase;
    let mask_uv = hgrp_unity_uv(uv) * p.offset_mask_st.xy + p.offset_mask_st.zw
        + p.offset_mask_speed.xy * time_data.time + p.offset_mask_speed.zw * custom1_y;
    let m = p.offset_mask_power * 0.2;
    return m * textureSampleLevel(offset_mask_tex, offset_mask_tex_sampler, hgrp_unity_uv(mask_uv), 0.0).x - m + 1.0;
}
