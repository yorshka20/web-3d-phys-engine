// VFXRefract blend (_USE_BLEND, dump variants b207 / b209; material/hgrp/subsystems.ts
// refractBlend): rgb = (1 − BlendColor.a) + texel.rgb × BlendColor.rgb × BlendColor.a, the
// color's factor; a = the texel's alpha, the opacity's.
fn hgrp_vfxrefract_blend(uv: vec2<f32>, custom: f32, offset: vec2<f32>) -> vec4<f32> {
    let p = hgrp_vfxrefract;
    let blend_uv = hgrp_vfxrefract_layer_uv(uv, p.blend_uv_speed, custom, p.blend_uv_rotate, p.blend_st)
        + offset * p.blend_use_refract;
    let texel = hgrp_vfx_as_alpha(textureSample(blend_tex, blend_tex_sampler, hgrp_unity_uv(blend_uv)), p.blend_as_alpha);
    return vec4<f32>(
        vec3<f32>(1.0 - p.blend_color.a) + texel.rgb * p.blend_color.rgb * p.blend_color.a,
        texel.a,
    );
}
