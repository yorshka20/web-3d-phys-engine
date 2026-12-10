// HGRP/Effect/VFXSmoke_SixWay — smoke sheets lit through baked six-way lightmaps, on mesh
// renderers and particles. The `vfxsmoke_sixway` ForwardOnly pass under _USE_SIXWAY_LIGHTMAP;
// its other keywords are static subsystems (render/material/subsystems.ts sixWay*, softBlend),
// its float toggles uniform fields (HGRPVfxSmokeSixWayParams). The output is straight: the
// blend factors (_SrcBlend / _DstBlend) take it as it is.
//
//   streams   uv0 = T0.xy, uv1 = lerp(T1.xy, T0.zw, InParticle), custom1 = T1 × InParticle
//   tint      TintColor × vertex color, rgb × Intensity, a × Alpha, × mask; the dissolve edge
//             blends toward EdgeColor × edge × Intensity; rgb += max(rgb − ExpThreshold, 0) ×
//             ExpIntensity, clamped to 1000. It colors the smoke only through the absorption
//   absorb    r = (AbsorptionRange + 1/π) × 1.46694; per channel e = 1 − log2(tint) × 0.43068;
//             curve(x) = min(r, sat(x / r)^e × r)
//   frame     tangent T along +u of uv0, B = N × T, and −N: a light direction L becomes
//             l = (L·T, L·B, −L·N), its weights l² picking each axis's positive or negative map
//   key       light color × curve(l² · (l ≥ 0 ? positive : negative))
//   ambient   Σ curve over the six map channels × irradiance(N), its saturation
//             lerp(luma, c, EnvLightSaturation)
//   alpha     positive.a × sat(tint.a × dissolve × soft × near fade)
//
// The tangent comes from the screen derivatives of the position and uv0, so a mesh and every
// particle shape (whose expansion carries no tangent) share one frame. Left out: the punctual
// lights, the key light's shadow, fog, volumetric compose, the motion-vector and responsive
// targets, and the main / disturb / blend / weight / emissive-ramp layers. The engine's effect
// color grade (_VFXParams1) reads as neutral.

struct HGRPVfxSmokeSixWayVaryings {
    @builtin(position) position: vec4<f32>,
    @location(0) world_position: vec3<f32>,
    @location(1) world_normal: vec3<f32>,
    @location(2) texcoord0: vec4<f32>,
    @location(3) texcoord1: vec4<f32>,
    @location(4) color: vec4<f32>,
}

fn hgrp_vfxsmokesixway_layer_uv(uv: vec2<f32>, speed: vec4<f32>, custom: f32, rotate: vec4<f32>, st: vec4<f32>) -> vec2<f32> {
    return hgrp_vfx_rotate(uv + speed.xy * time_data.time + speed.zw * custom, rotate) * st.xy + st.zw;
}

fn hgrp_vfxsmokesixway_absorb(x: f32, range: f32, exponent: vec3<f32>) -> vec3<f32> {
    return min(vec3<f32>(range), pow(vec3<f32>(clamp(x / range, 0.0, 1.0)), exponent) * range);
}

@fragment
fn fs_main(input: HGRPVfxSmokeSixWayVaryings) -> @location(0) vec4<f32> {
    let p = hgrp_vfxsmokesixway;
    let uv0 = unity_uv(input.texcoord0.xy);
    let uv1 = unity_uv(mix(input.texcoord1.xy, input.texcoord0.zw, p.in_particle));
    let custom1 = input.texcoord1 * p.in_particle;

    let normal = normalize(input.world_normal);
    let dp1 = dpdx(input.world_position);
    let dp2 = dpdy(input.world_position);
    let duv1 = dpdx(uv0);
    let duv2 = dpdy(uv0);
    let along_u = (dp1 * duv2.y - dp2 * duv1.y) * sign(duv1.x * duv2.y - duv2.x * duv1.y);
    let tangent = normalize(along_u - normal * dot(normal, along_u));
    let bitangent = cross(normal, tangent);

    let lightmap_uv = hgrp_vfxsmokesixway_layer_uv(uv0, p.lightmap_uv_speed, custom1.x, p.lightmap_uv_rotate, p.lightmap_st);
    let positive = textureSample(positive_axes_lightmap, positive_axes_lightmap_sampler, unity_uv(lightmap_uv));
    let negative = textureSample(negative_axes_lightmap, negative_axes_lightmap_sampler, unity_uv(lightmap_uv));

    let vertex_color = mix(input.color, vec4<f32>(1.0), p.disable_vert_color);
    let tint_color = p.tint_color * vertex_color;
    let tint = vec4<f32>(tint_color.rgb * p.tint_intensity, tint_color.a * p.tint_alpha) *
        hgrp_vfxsmokesixway_mask(uv0, uv1, custom1.y);
    let dissolve = hgrp_vfxsmokesixway_dissolve(uv0, uv1, custom1.y, custom1.z);
    let edged = mix(tint.rgb, p.dissolve_emissive_color.rgb * dissolve.y * p.tint_intensity, vec3<f32>(dissolve.y));
    let view_depth = hgrp_vfx_view_metres(input.world_position);
    let coverage = clamp(
        tint.a * dissolve.x * hgrp_vfxbase_soft_blend(input.position, view_depth) *
            hgrp_vfx_near_fade(view_depth, p.near_fade, p.use_near_fade),
        0.0,
        1.0,
    );
    let color = clamp(
        edged + max(edged - vec3<f32>(p.exp_threshold), vec3<f32>(0.0)) * p.exp_intensity,
        vec3<f32>(0.0),
        vec3<f32>(1000.0),
    );

    let range = (p.absorption + 0.31830987) * 1.4669422;
    // log2(0) is −inf: the floor keeps a black channel at a finite, fully absorbing exponent
    let exponent = vec3<f32>(1.0) - log2(max(color, vec3<f32>(1e-6))) * 0.43067658;

    let l = key_light_dir();
    let lt = vec3<f32>(dot(l, tangent), dot(l, bitangent), -dot(l, normal));
    let toward = select(negative.rgb, positive.rgb, lt >= vec3<f32>(0.0));
    let key = scene_lighting.light_color.rgb * hgrp_vfxsmokesixway_absorb(dot(lt * lt, toward), range, exponent);

    let lit_sum = hgrp_vfxsmokesixway_absorb(positive.r, range, exponent) +
        hgrp_vfxsmokesixway_absorb(positive.g, range, exponent) +
        hgrp_vfxsmokesixway_absorb(positive.b, range, exponent) +
        hgrp_vfxsmokesixway_absorb(negative.r, range, exponent) +
        hgrp_vfxsmokesixway_absorb(negative.g, range, exponent) +
        hgrp_vfxsmokesixway_absorb(negative.b, range, exponent);
    let ambient_raw = lit_sum * env_irradiance(normal);
    let ambient = mix(vec3<f32>(dot(ambient_raw, vec3<f32>(0.2126729, 0.7151522, 0.072175))), ambient_raw, p.env_light_saturation);

    return hgrp_debug_view(vec4<f32>(ambient + key, positive.a * coverage), input.texcoord0.xy);
}
