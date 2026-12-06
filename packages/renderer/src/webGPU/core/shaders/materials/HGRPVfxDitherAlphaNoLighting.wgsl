// HGRP/Effect/VFXDitherAlphaNoLighting — VFXDitherAlpha's dithered cut under an unlit color pass.
// The game splits it over two passes: DepthOnly discards by the dither of the coverage and
// writes depth, then ForwardOnly (ZTest Equal, no blending) writes the tinted color scaled by
// the coverage; here one opaque fragment does both. Transcribed from the motion-vector variants
// of the dump: DepthOnly b298 (_USE_DISTURB), b316 / b319 (_USE_MASK), ForwardOnly b108 / b113.
// It shares VFXDitherAlpha's uniform block and its disturb hook.
//
//   streams   as VFXDitherAlpha: uvA = TEXCOORD0.xy; with _InParticle uvB = TEXCOORD0.zw and
//             custom1 = TEXCOORD1, else uvB = TEXCOORD1.xy and custom1 = 0
//   coverage  sat(Tint.a × vcol.a × TintColorAlpha × (main.a or main.r) × (mask.a or mask.r)
//             × near fade); the mask ("Use Mask", which the shader labels alpha-only) scrolls
//             with custom1.y and takes the disturb offset × _MaskTexUseDisturb
//   cut       pow(coverage, DitherAlphaExp) against the dither, as VFXDitherAlpha
//   color     Tint.rgb × vcol.rgb × TintColorIntensity × (main.rgb, or 1 when the alpha comes
//             from red) ÷ exposure when ignoring it, clamped to 0..1000, × coverage
//
// The dump's ForwardOnly has no _USE_MASK variant (the dump predates the materials that set
// it): the mask enters the color pass through the coverage it shares with DepthOnly.
// Engine globals read as their neutral values: the per-draw unity_Float4x5 parameters 0,
// unity_LODFade 0, _GlobalMipBias 0.

@fragment
fn fs_main(input: HGRPLitEffectVaryings) -> @location(0) vec4<f32> {
    let p = hgrp_vfxditheralpha;
    // Unity's v-up UV space (core/hgrp_uv.wgsl): flipped in here, back at each sample
    let uv_a = hgrp_unity_uv(input.texcoord0.xy);
    let uv_b = hgrp_unity_uv(mix(input.texcoord1.xy, input.texcoord0.zw, p.in_particle));
    let custom1 = input.texcoord1 * p.in_particle;
    let vcol = mix(input.color, vec4<f32>(1.0), p.disable_vert_color);

    let disturb = hgrp_vfxditheralpha_disturb(uv_a, uv_b, custom1.y);
    let main_uv = hgrp_vfx_layer_uv(
        uv_a,
        uv_b,
        p.main_uv_weights,
        p.main_uv_speed,
        custom1.x,
        p.main_uv_rotate,
        p.main_st,
    );
    let main = hgrp_vfx_as_alpha(
        textureSample(main_tex, main_tex_sampler, hgrp_unity_uv(main_uv + disturb * p.main_use_disturb)),
        p.main_as_alpha,
    );
    let mask = hgrp_vfxditheralpha_mask(uv_a, uv_b, custom1.y, disturb);

    let view_depth = hgrp_vfx_view_metres(input.world_position);
    let coverage = clamp(
        p.tint_color.a * vcol.a * p.tint_alpha * main.a * mask *
            hgrp_vfx_near_fade(view_depth, p.near_fade, p.use_near_fade),
        0.0,
        1.0,
    );
    if (!hgrp_vfx_dither_keep(pow(coverage, p.dither_exp), input.position.xy, p.dither_tiling, p.dither_mode, p.dither_edge)) {
        discard;
    }

    let rgb = clamp(
        p.tint_color.rgb * vcol.rgb * p.tint_intensity * main.rgb * hgrp_vfx_exposure_scale(p.ignore_post_exposure),
        vec3<f32>(0.0),
        vec3<f32>(1000.0),
    );
    return hgrp_debug_view(vec4<f32>(rgb * coverage, 1.0), input.texcoord0.xy);
}
