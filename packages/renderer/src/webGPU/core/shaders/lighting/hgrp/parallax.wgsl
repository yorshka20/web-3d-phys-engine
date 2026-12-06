// Parallax subsystem (_UseParallax / _PARALLAX_MAP, hgrp-shading-model.md §1.17): an
// emissive pattern seen "inside" the surface. The view ray, taken to tangent space (the frame
// built on the mapped normal or, by default, the vertex normal), is marched through the height in
// _ParallaxTex.r — at most _ParallaxMarchNum steps of _ParallaxScale / steps — and the height
// read at the hit lights the surface in _ParallaxColor (HDR), weighted by the base alpha.
// Off-stub: no glow.
fn hgrp_parallax_glow(
    uv0: vec2<f32>,
    geom_n: vec3<f32>,
    mapped_n: vec3<f32>,
    tangent: vec3<f32>,
    handedness: f32,
    view_dir: vec3<f32>,
) -> vec3<f32> {
    let m = hgrp_material;
    let n = select(geom_n, mapped_n, m.parallax_use_normal > 0.5);
    let inv_len = 1.0 / length(n);
    let tbn = transpose(mat3x3<f32>(
        tangent * inv_len,
        cross(n, tangent) * select(-1.0, 1.0, handedness > 0.0) * inv_len,
        n * inv_len,
    ));
    let v = normalize(tbn * view_dir);
    let st = m.parallax_tex_st;
    // The tangent frame is the exported Unity one (its bitangent runs along Unity's +v), so the
    // march offsets UVs in Unity's space
    let uv = hgrp_unity_uv(uv0) * st.xy + st.zw;
    // Gradients of the unscaled UV, taken before the march: the loop's control flow is not uniform
    let ddx_uv = dpdx(uv0);
    let ddy_uv = dpdy(uv0);
    let steps = min(m.parallax_march_num, 20.0);
    let layer_step = 1.0 / steps;
    let uv_step = (v.xy / max(v.z, 0.001)) * (-m.parallax_scale) * layer_step;

    var layer = 1.0 - layer_step;
    var offset = uv_step;
    var previous = 0.0;
    var hit = 0.0;
    var i = 0.0;
    loop {
        if i >= steps + 1.0 {
            hit = previous;
            break;
        }
        let height = textureSampleGrad(parallax_tex, base_sampler, hgrp_unity_uv(uv + offset), ddx_uv, ddy_uv).r;
        if height > layer {
            hit = height;
            break;
        }
        i = i + 1.0;
        offset = offset + uv_step;
        layer = layer - layer_step;
        previous = height;
    }
    // The final read interpolates between the last two heights along ONE step from the surface,
    // not along the accumulated offset, which is what the reference renders show (hgrp-shading-model §1.17)
    let t = (previous - 1.0) / ((previous - hit) + layer - 1.0);
    let glow = textureSampleGrad(parallax_tex, base_sampler, hgrp_unity_uv(uv_step * t + uv), ddx_uv, ddy_uv).r;
    return m.parallax_color.rgb * glow;
}
