// VFXAdvance blend (_USE_BLEND, dump variant b283 lines 110-113; material/hgrp/subsystems.ts
// vfxAdvanceBlend): _BlendTex under _BlendTint added to the color, as far as the summed
// coverage of the two times the tint's alpha reaches.
fn hgrp_vfxadvance_blend(sets: HGRPVfxAdvanceUvSets, color: vec4<f32>, vertex_color: vec4<f32>) -> vec3<f32> {
    let p = hgrp_vfxadvance;
    let tint = p.blend_tint * mix(vertex_color, vec4<f32>(1.0), p.blend_disable_vert_color);
    let uv = hgrp_vfxadvance_uv(sets, p.blend_uv_weights, p.blend_uv_speed, p.blend_uv_rotate, p.blend_st, sets.custom1.y);
    let blend = textureSample(blend_tex, blend_tex_sampler, uv);
    return color.rgb + blend.rgb * clamp((color.a + blend.a) * tint.a, 0.0, 1.0) * tint.rgb;
}
