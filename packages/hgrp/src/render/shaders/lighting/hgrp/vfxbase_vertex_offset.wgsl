// VFXBaseV2 vertex offset (_USE_VERTOFFSET; render/material/subsystems.ts
// vertexOffset): a world-space push along _OffsetDir (SwitchDir 1: world axis; 0: the axis in
// object space) or the normal (2), by _OffsetIntensity plus _OffsetDir.w per unit of
// custom1.y, times _OffsetTex.r (signed with _Bi_Offset), the mask and the vertex alpha weight.
// `normal_dir` is the object normal through the model's 3x3, scale kept, not renormalized.
fn hgrp_vfxbase_vertex_offset(
    normal_dir: vec3<f32>,
    uv: vec2<f32>,
    custom1_y: f32,
    mask: f32,
    weight: f32,
) -> vec3<f32> {
    let p = hgrp_vfxbase;
    let push = textureSampleLevel(
        offset_tex,
        offset_tex_sampler,
        hgrp_vfx_offset_uv(uv, p.offset_tex_st, p.offset_speed, custom1_y),
        0.0,
    ).x * (1.0 + p.bi_offset) - p.bi_offset;
    return hgrp_vfx_offset_dir(normal_dir, p.offset_dir, p.offset_switch_dir) *
        (p.offset_intensity + p.offset_dir.w * custom1_y) * push * mask * weight;
}
