// HGRP/FogSimple — unlit fog cards on mesh renderers: the `fogsimple` ForwardOnly pass under
// _USE_SOFTBLEND (render/material/subsystems.ts softBlend); its float toggles are uniform fields
// (HGRPFogSimpleParams). The output is premultiplied: the blend factors (_SrcBlend /
// _DstBlend: One / One additive, One / OneMinusSrcAlpha alpha) take it as it is.
//
//   alpha   (1 − NoiseIntensity + noise.r × NoiseIntensity) × mask.r × BaseColor.a, × the wind
//           term, × the fresnel term, × distance fade × top fade × soft fade × BaseAlphaIntensity,
//           clamped to 0..1
//   color   BaseColor.rgb, toward × the key light color by _UseLighting, × the wind term and the
//           fresnel term
//   wind    1 − UseWind + (1 − WindNoiseIntensity + sat(lerp(−contrast, contrast + 1, n)) ×
//           WindNoiseIntensity) × UseWind, n the noise at uv × WindScale × (separate xy scale)
//           scrolled by (−WindDirX, WindDirY) × time × WindSpeed
//   fresnel lerp(1, pow(max(|lerp(1 − f, f, FlipFresnel)|, 2⁻¹¹), FresnelContract),
//           FresnelIntensity), f = sat(V·N), N the vertex normal turned toward the viewer
//   fades   distance: sat((d − DistanceFadeStart)/(End − Start)) × the same over the near pair,
//           d the view depth or (_UseObjectCenterDistanceFade) the origin's distance to the
//           camera; top: sat((origin.y − y) / |object y axis| × TopFadeContract + TopFadeOffset)
//
// Left out: _USE_LIGHTING (the directional / indirect light, normal map; no shipped material
// enables it), _USE_FOG, volumetric compose, the depth prepass (_UsePreDepth). The engine's
// effect color grade (_VFXParams1) reads as neutral.

struct HGRPFogSimpleVaryings {
    @builtin(position) position: vec4<f32>,
    @location(0) world_position: vec3<f32>,
    @location(1) world_normal: vec3<f32>,
    @location(2) uv0: vec2<f32>,
}

fn hgrp_fogsimple_fade(d: f32, start: f32, end: f32) -> f32 {
    return clamp((d - start) / (end - start), 0.0, 1.0);
}

@fragment
fn fs_main(
    input: HGRPFogSimpleVaryings,
    @builtin(front_facing) front_facing: bool,
) -> @location(0) vec4<f32> {
    let p = hgrp_fogsimple;
    // Unity's v-up UV space (core/unity_uv.wgsl): flipped in here, back at each sample
    let uv = unity_uv(input.uv0);
    let noise = textureSample(noise_tex, noise_tex_sampler, unity_uv(uv * p.noise_st.xy + p.noise_st.zw)).r;
    let mask = textureSample(main_tex, main_tex_sampler, unity_uv(uv * p.main_st.xy + p.main_st.zw)).r;
    let base_alpha = (1.0 - p.noise_intensity + noise * p.noise_intensity) * mask * p.base_color.a;
    let base_rgb = mix(p.base_color.rgb, p.base_color.rgb * scene_lighting.light_color.rgb, p.use_lighting);

    let keep = 1.0 - p.use_separate_scale;
    let wind_uv = uv * p.wind_scale *
        vec2<f32>(keep + p.wind_scale_x * p.use_separate_scale, keep + p.wind_scale_y * p.use_separate_scale) +
        vec2<f32>(-p.wind_dir_x, p.wind_dir_y) * (time_data.time * p.wind_speed);
    let wind_noise = textureSample(noise_tex, noise_tex_sampler, unity_uv(wind_uv)).r;
    let wind = 1.0 - p.use_wind + (1.0 - p.wind_noise_intensity +
        clamp(mix(-p.wind_noise_contrast, p.wind_noise_contrast + 1.0, wind_noise), 0.0, 1.0) *
        p.wind_noise_intensity) * p.use_wind;

    let view = normalize(mvp.camera_pos - input.world_position);
    let f = clamp(dot(view, input.world_normal * select(-1.0, 1.0, front_facing)), 0.0, 1.0);
    let rim = mix(1.0, pow(max(abs(mix(1.0 - f, f, p.flip_fresnel)), 1.0 / 2048.0), p.fresnel_contract), p.fresnel_intensity);
    let shaded = vec4<f32>(base_rgb, base_alpha) * wind * select(1.0, rim, p.use_fresnel != 0.0);

    let origin = mvp.model_matrix[3].xyz;
    let fade_distance = select(
        hgrp_vfx_view_metres(input.world_position),
        length(origin - mvp.camera_pos) / hgrp_vfx_units_per_metre(),
        p.object_center_distance_fade > 0.5,
    );
    let distance_fade = hgrp_fogsimple_fade(fade_distance, p.distance_fade_start, p.distance_fade_end) *
        hgrp_fogsimple_fade(fade_distance, p.near_fade_start, p.near_fade_end);
    let top = clamp(
        (origin.y - input.world_position.y) / max(length(mvp.model_matrix[1].xyz), 1.1754944e-38) *
            p.top_fade_contract + p.top_fade_offset,
        0.0,
        1.0,
    );
    let soft = hgrp_vfxbase_soft_blend(input.position, hgrp_vfx_view_metres(input.world_position));
    let alpha = clamp(shaded.a * distance_fade * top * soft * p.base_alpha_intensity, 0.0, 1.0);
    return hgrp_debug_view(vec4<f32>(shaded.rgb * alpha, alpha), input.uv0);
}
