// VFXWater's vertex offset (_USE_VERTOFFSET, dump variant b201; material/hgrp/subsystems.ts
// waterVertexOffset): a world-space push along _OffsetDir (SwitchDir 1: world axis; 0: the axis
// in object space) or the normal (2), by _OffsetIntensity plus _OffsetDir.w per unit of
// custom1.y, times _OffsetTex.r (signed with _Bi_Offset), sampled on uv0 or uv1 (_OffsetUVSet).
// `normal_dir` is the object normal through the model's 3x3, scale kept, as the game reads it.
fn hgrp_vfxwater_vertex_offset(
    normal_dir: vec3<f32>,
    texcoord0: vec4<f32>,
    texcoord1: vec4<f32>,
) -> vec3<f32> {
    let p = hgrp_vfxwater;
    let uv1 = mix(texcoord1.xy, texcoord0.zw, p.in_particle);
    let custom1_y = texcoord1.y * p.in_particle;
    let uv = mix(texcoord0.xy, uv1, p.offset_uv_set);
    let axis_dir = (mvp.model_matrix * vec4<f32>(p.offset_dir.xyz, 0.0)).xyz;
    var dir = select(axis_dir, normal_dir, p.offset_switch_dir == 2.0);
    dir = select(dir, p.offset_dir.xyz * hgrp_vfx_units_per_metre(), p.offset_switch_dir == 1.0);
    let offset_uv = hgrp_unity_uv(uv) * p.offset_tex_st.xy + p.offset_tex_st.zw
        + p.offset_speed.xy * time_data.time + p.offset_speed.zw * custom1_y;
    let push = textureSampleLevel(offset_tex, offset_tex_sampler, hgrp_unity_uv(offset_uv), 0.0).x * (1.0 + p.bi_offset)
        - p.bi_offset;
    return dir * (p.offset_intensity + p.offset_dir.w * custom1_y) * push;
}
