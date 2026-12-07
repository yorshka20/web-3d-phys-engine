// The second main map of VFXDitherAlpha and VFXDitherAlphaNoLighting (_USE_MAIN2;
// material/hgrp/subsystems.ts ditherMain2), color only: (map, or white when its alpha comes from
// red) × _MainTex2Color, multiplied into or added to the tinted main color by _MainTex2BlendMode.
// The UV scrolls with custom1.y and takes the disturb offset × _MainTex2UseDisturb.
fn hgrp_vfxditheralpha_main2(base: vec3<f32>, sets: HGRPVfxUvSets, custom: f32, disturb: vec2<f32>) -> vec3<f32> {
    let p = hgrp_vfxditheralpha;
    let uv = hgrp_vfx_layer_uv(sets, p.main2_uv_weights, p.main2_uv_speed, custom, p.main2_uv_rotate, p.main2_st);
    let layer = hgrp_vfx_as_alpha(
        textureSample(main_tex2, main_tex2_sampler, hgrp_unity_uv(uv + disturb * p.main2_use_disturb)),
        p.main2_as_alpha,
    ).rgb * p.main2_color.rgb;
    return mix(base * layer, base + layer, p.main2_blend_mode);
}
