// VFXDecal's parallax (_USE_PARALLAX; material/hgrp/subsystems.ts decalParallax): the height
// field _DepthTex.r marched in 30 steps from the surface along the view ray, tangent frame
// (box x, box z, box y), each step view.xy / view.z × −ParallaxScale / 30; the first step whose
// height rises above its layer ends the march, and the offset is refined between it and the
// step before (parallax occlusion mapping). Every step is sampled, the hit carried by select,
// so the march has no data-dependent control flow. In and out in Unity's v-up UV space.
const HGRP_VFXDECAL_PARALLAX_STEPS: i32 = 30;

fn hgrp_vfxdecal_parallax(uv: vec2<f32>, view_tangent: vec3<f32>) -> vec2<f32> {
    let p = hgrp_vfxdecal;
    let layer_step = 1.0 / f32(HGRP_VFXDECAL_PARALLAX_STEPS);
    let step_uv = view_tangent.xy / view_tangent.z * -p.parallax_scale * layer_step;
    let ddx_uv = dpdx(hgrp_unity_uv(uv));
    let ddy_uv = dpdy(hgrp_unity_uv(uv));
    var offset = step_uv;
    var layer = 1.0 - layer_step;
    var height = 0.0;
    var prev_offset = vec2<f32>(0.0);
    var prev_layer = 1.0;
    var prev_height = 0.0;
    var hit = false;
    for (var i = 0; i <= HGRP_VFXDECAL_PARALLAX_STEPS; i++) {
        let sampled = textureSampleGrad(depth_tex, depth_tex_sampler, hgrp_unity_uv(uv + offset), ddx_uv, ddy_uv).x;
        height = select(sampled, height, hit);
        let now = hit || sampled > layer;
        prev_offset = select(offset, prev_offset, now);
        prev_layer = select(layer, prev_layer, now);
        prev_height = select(sampled, prev_height, now);
        offset = select(offset + step_uv, offset, now);
        layer = select(layer - layer_step, layer, now);
        hit = now;
    }
    return prev_offset + step_uv * ((prev_height - prev_layer) / ((prev_height - height) + layer - prev_layer));
}

// The crack the parallax lights: CrackMask.r read at the parallax-offset main UV picks between
// CrackColor × crack and the crack noise × CrackNoiseColor × CrackNoiseIntensity; added to the
// color. The noise scrolls by time after its tiling and takes the same parallax offset.
fn hgrp_vfxdecal_crack(
    main_uv: vec2<f32>,
    uv: HGRPVfxDecalUv,
    disturb: vec2<f32>,
    parallax: vec2<f32>,
) -> vec3<f32> {
    let p = hgrp_vfxdecal;
    let crack = textureSample(crack_mask, crack_mask_sampler, hgrp_unity_uv(main_uv)).x;
    let layer = hgrp_vfxdecal_uv(uv, p.crack_noise_switch_uv) * p.crack_noise_st.xy + p.crack_noise_st.zw +
        p.crack_noise_speed.xy * time_data.time + disturb * p.crack_noise_use_disturb + parallax;
    let noise = textureSample(crack_noise_tex, crack_noise_tex_sampler, hgrp_unity_uv(layer));
    return mix(p.crack_color * crack, noise * p.crack_noise_color * p.crack_noise_intensity, vec4<f32>(crack)).rgb;
}
