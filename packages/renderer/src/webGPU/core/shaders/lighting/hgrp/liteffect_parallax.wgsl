// LitEffect's interior layer (_PARALLAX_MAP, dump variants b233 / b236; material/hgrp/
// subsystems.ts litParallax), added to the emission: a linear march through
// _ParallaxNoiseMap.r along the tangent-space view, refined between the last two layers, picks
// where _ParallaxMap.g blends the dark and bright colors; × the mask (squared), a fresnel and a
// cosine pulse. No preset assigns the noise map, so it reads black — no layer is hit before the
// last, and the offset comes out as a fixed view-dependent shift.
//
// The mask is the base alpha (or MRO.a past _ParallaxMaskChannel 1): _UseParallaxMask's own
// map is set by no material and not bound. The pulse's two global terms — brightening near the
// character (_ParallaxCharPos, _VFXParams0.xyz) and around _VFXParams2 — read as 0.
// _ParallaxMarchNum is a uint in the game's constant buffer and a Float property; taken as
// its integer value here, at most 20 either way.
fn hgrp_liteffect_parallax(
    uv0: vec2<f32>,
    uv1: vec2<f32>,
    base_alpha: f32,
    mro_alpha: f32,
    t: vec3<f32>,
    b: vec3<f32>,
    n: vec3<f32>,
    view: vec3<f32>,
    shaded_normal: vec3<f32>,
    world_position: vec3<f32>,
) -> vec3<f32> {
    let p = hgrp_liteffect;
    // The march samples with the derivatives of uv0, as the game does; taken here, in uniform
    // control flow, for the loop below
    let grad_x = dpdx(uv0);
    let grad_y = dpdy(uv0);
    let mask = mix(
        mix(base_alpha, mro_alpha, clamp(p.parallax_mask_channel - 1.0, 0.0, 1.0)),
        0.0,
        p.parallax_mask_by_layer_blend,
    );

    let tangent_view = normalize(vec3<f32>(dot(t, view), dot(b, view), dot(n, view)));
    // In Unity's UV space, where the tangent frame and the tilings are authored
    let uv_base = hgrp_unity_uv(mix(uv0, uv1, p.parallax_uv_type));
    let noise_uv = uv_base * p.parallax_noise_tiling;
    let steps = min(floor(p.parallax_march_num), 20.0);
    let layer_step = 1.0 / steps;
    let offset_step = (tangent_view.xy / (tangent_view.z + 0.42)) / max(tangent_view.z, 0.001) *
        (-p.parallax_strength * layer_step);

    var layer = 1.0 - layer_step;
    var offset = offset_step;
    var prev_offset = vec2<f32>(0.0);
    var prev_height = 0.0;
    var prev_layer = 1.0;
    var hit_height = 0.0;
    var i = 0.0;
    loop {
        if (i >= steps + 1.0) {
            hit_height = prev_height;
            break;
        }
        let height = textureSampleGrad(parallax_noise_map, parallax_noise_map_sampler, hgrp_unity_uv(noise_uv + offset), grad_x, grad_y).x;
        if (height > layer) {
            hit_height = height;
            break;
        }
        prev_offset = offset;
        prev_height = height;
        prev_layer = layer;
        offset += offset_step;
        layer -= layer_step;
        i += 1.0;
    }
    let refined = prev_offset +
        offset_step * ((prev_height - prev_layer) / ((prev_height - hit_height) + layer - prev_layer));

    let lookup_uv = (uv_base + refined) * p.parallax_tiling;
    let lookup = textureSampleGrad(parallax_map, parallax_map_sampler, hgrp_unity_uv(lookup_uv), grad_x * p.parallax_tiling, grad_y * p.parallax_tiling).y;
    let c = mix(p.parallax_color_dark.rgb, p.parallax_color.rgb, vec3<f32>(lookup));
    let fresnel = pow(max(clamp(dot(view, shaded_normal), 0.0, 1.0), 0.001), floor(p.parallax_fresnel_strength));
    let dim = 1.0 - p.parallax_min_brightness;
    let origin = mvp.model_matrix[3].xyz;
    let pulse = (cos(time_data.time * 0.05 * p.parallax_anim_speed + p.parallax_anim_random * (origin.x + origin.y + origin.z)) +
        (p.parallax_min_brightness + 1.0) / dim) * (dim * 0.5);
    let layer_color = clamp(c * (mask * fresnel) * mask * pulse, vec3<f32>(0.0), vec3<f32>(1000.0)) *
        hgrp_vfx_exposure_scale(select(0.0, 1.0, p.parallax_ignore_post_exposure != 0.0));
    return select(vec3<f32>(0.0), layer_color * p.parallax_intensity, mask > 0.01);
}
