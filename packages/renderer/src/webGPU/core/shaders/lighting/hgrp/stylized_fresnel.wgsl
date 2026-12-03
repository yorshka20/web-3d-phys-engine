// Stylized fresnel subsystem (_EnableStylizedFresnel / _STYLIZED_FRESNEL,
// hgrp-decompiled-formulas.md §1.16): a view-angle rim, breaking up through a noise map, that
// repaints the albedo toward _StylizedFresnelColor (fully on the lit side, by
// _StylizedFresnelShadow on the shadow color) and emits that color x its alpha. The noise reads
// UV0 or UV1 by _StylizedUVSet (the polar set is unused by every material), scrolling by
// _StylizedFresnelNoiseSpeed. Off-stub: hgrp_no_stylized_fresnel, a zero weight.
fn hgrp_stylized_fresnel(
    uv0: vec2<f32>,
    uv1: vec2<f32>,
    geom_n: vec3<f32>,
    mapped_n: vec3<f32>,
    view_dir: vec3<f32>,
) -> HGRPStylizedFresnel {
    let m = hgrp_material;
    let uv = mix(uv0, uv1, clamp(m.stylized_uv_set, 0.0, 1.0));
    let st = m.stylized_fresnel_noise_map_st;
    let noise = textureSample(
        stylized_fresnel_noise_map,
        base_sampler,
        hgrp_unity_uv((hgrp_unity_uv(uv) + vec2<f32>(m.stylized_fresnel_noise_speed * time_data.time)) * st.xy + st.zw),
    );
    let use_color = m.stylized_fresnel_noise_use_color != 0.0;
    let level = clamp((select(noise.r, noise.a, use_color) - 0.5) * m.stylized_noise_contrast + 0.5, 0.0, 1.0);
    let color = select(vec3<f32>(1.0), noise.rgb * level, use_color) * m.stylized_fresnel_color.rgb;
    let nv = dot(view_dir, select(geom_n, mapped_n, m.stylized_fresnel_use_normal_map > 0.5));
    let rim = select(1.0 - nv, nv, m.stylized_fresnel_invert != 0.0) + m.stylized_fresnel_bias +
        level * m.stylized_noise_bias_scale;
    let shaped = (pow(clamp(rim, 1e-4, 1.0), m.stylized_fresnel_pow) - m.stylized_fresnel_hardness) /
        max(0.001, 1.0 - m.stylized_fresnel_hardness);
    let weight = level * clamp(shaped * m.stylized_fresnel_amount, 0.0, 1.0);
    return HGRPStylizedFresnel(
        color,
        weight,
        weight * m.stylized_fresnel_shadow,
        color * (weight * m.stylized_fresnel_color.a),
    );
}
