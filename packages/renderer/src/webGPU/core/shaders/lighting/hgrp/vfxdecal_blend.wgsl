// VFXDecal's blend layer (_USE_BLEND; material/hgrp/subsystems.ts decalBlend): b × sat((c.a +
// b.a)·BlendTint.a) × BlendTint added to the base color's rgb. The authored UV applies the
// tiling twice — once with the rotation, again after the disturb — kept as authored.
fn hgrp_vfxdecal_blend(color: vec4<f32>, uv: HGRPVfxDecalUv, disturb: vec2<f32>) -> vec3<f32> {
    let p = hgrp_vfxdecal;
    let layer = hgrp_vfx_rotate(
        hgrp_vfxdecal_uv(uv, p.blend_switch_uv) + p.blend_uv_speed.xy * time_data.time +
            p.blend_uv_speed.zw * uv.custom.blend,
        p.blend_uv_rotate,
    ) * p.blend_st.xy + p.blend_st.zw + disturb * p.blend_use_disturb;
    let b = textureSample(blend_tex, blend_tex_sampler, hgrp_unity_uv(layer * p.blend_st.xy + p.blend_st.zw));
    return color.rgb + (b * clamp((color.a + b.a) * p.blend_tint.a, 0.0, 1.0) * p.blend_tint).rgb;
}
