// The vertex offset of VFXDitherAlpha and VFXDitherAlphaNoLighting (_USE_VERTOFFSET;
// render/material/subsystems.ts ditherVertexOffset): a world-space push along _OffsetDir or the
// normal (hgrp_vfx_offset_dir), by _OffsetIntensity plus _OffsetDir.w per unit of custom1.y,
// times _OffsetTex.r (signed with _Bi_Offset) and the offset mask. Unlike VFXBaseV2 no
// vertex-alpha weight and no pull toward the camera.
fn hgrp_vfxditheralpha_vertex_offset(normal_dir: vec3<f32>, uv: vec2<f32>, custom1_y: f32, mask: f32) -> vec3<f32> {
    let p = hgrp_vfxditheralpha;
    let push = textureSampleLevel(
        offset_tex,
        offset_tex_sampler,
        hgrp_vfx_offset_uv(uv, p.offset_tex_st, p.offset_speed, custom1_y),
        0.0,
    ).x * (1.0 + p.bi_offset) - p.bi_offset;
    return hgrp_vfx_offset_dir(normal_dir, p.offset_dir, p.offset_switch_dir) *
        (p.offset_intensity + p.offset_dir.w * custom1_y) * push * mask;
}
