// VFXWater's vertex offset (_USE_VERTOFFSET; render/material/subsystems.ts
// waterVertexOffset): a world-space push along _OffsetDir (SwitchDir 1: world axis; 0: the axis
// in object space) or the normal (2), by _OffsetIntensity plus _OffsetDir.w per unit of
// custom1.y, times _OffsetTex.r (signed with _Bi_Offset), sampled on uv0 or uv1 (_OffsetUVSet).
// `normal_dir` is the object normal through the model's 3x3, scale kept, not renormalized.
fn hgrp_vfxwater_vertex_offset(
    normal_dir: vec3<f32>,
    texcoord0: vec4<f32>,
    texcoord1: vec4<f32>,
) -> vec3<f32> {
    let p = hgrp_vfxwater;
    let uv1 = mix(texcoord1.xy, texcoord0.zw, p.in_particle);
    let custom1_y = texcoord1.y * p.in_particle;
    let uv = mix(texcoord0.xy, uv1, p.offset_uv_set);
    let push = textureSampleLevel(
        offset_tex,
        offset_tex_sampler,
        hgrp_vfx_offset_uv(uv, p.offset_tex_st, p.offset_speed, custom1_y),
        0.0,
    ).x * (1.0 + p.bi_offset) - p.bi_offset;
    return hgrp_vfx_offset_dir(normal_dir, p.offset_dir, p.offset_switch_dir) *
        (p.offset_intensity + p.offset_dir.w * custom1_y) * push;
}
