// VFXIce parallax (_PARALLAX_MAP, dump variant b32; material/hgrp/subsystems.ts iceParallax):
// a steep march through _ParallaxTex.x along the tangent-space view, the hit's height repainting
// the color toward _ParallaxColor. As the game does, the march takes its gradients from uvBase,
// starts one step in, and divides the step by the view's z twice.
fn hgrp_vfxice_parallax(uv_base: vec2<f32>, view_ts: vec3<f32>, color: vec3<f32>) -> vec3<f32> {
    let p = hgrp_vfxice;
    let uv = uv_base * p.parallax_st.xy + p.parallax_st.zw;
    let ddx_base = dpdx(uv_base);
    let ddy_base = dpdy(uv_base);
    let ddx_uv = dpdx(uv);
    let ddy_uv = dpdy(uv);
    let v = normalize(view_ts);
    let steps = min(u32(max(p.parallax_march_num, 0.0)), 20u);
    let step = 1.0 / f32(steps);
    let delta = (v.xy / (v.z + 0.42)) / max(v.z, 0.001) * (-p.parallax_scale) * step;

    var layer = 1.0 - step;
    var offset = delta;
    var prev_offset = vec2<f32>(0.0);
    var prev_height = 0.0;
    var prev_layer = 1.0;
    var hit_height = 0.0;
    var hit = false;
    for (var i = 0u; i < steps + 1u; i++) {
        let height = textureSampleGrad(parallax_tex, parallax_tex_sampler, hgrp_unity_uv(uv + offset), ddx_base, ddy_base).x;
        if height > layer {
            hit_height = height;
            hit = true;
            break;
        }
        prev_offset = offset;
        prev_height = height;
        prev_layer = layer;
        offset += delta;
        layer -= step;
    }
    if !hit {
        hit_height = prev_height;
    }
    let t = (prev_height - prev_layer) / ((prev_height - hit_height) + layer - prev_layer);
    let mask = textureSampleGrad(parallax_tex, parallax_tex_sampler, hgrp_unity_uv(prev_offset + delta * t + uv), ddx_uv, ddy_uv).x;
    return mix(color, p.parallax_color.rgb, vec3<f32>(mask));
}
