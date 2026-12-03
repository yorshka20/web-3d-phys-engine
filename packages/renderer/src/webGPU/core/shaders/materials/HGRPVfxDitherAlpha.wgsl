// HGRP/Effect/VFXDitherAlpha — an opaque surface cut by a screen-space dither of its alpha.
// The game splits it over two passes: DepthOnly discards by the dither and writes depth, then
// the HGBuffer pass (ZTest Equal) writes the surface where depth survived; here one opaque
// fragment does both and shades the GBuffer surface through the Default Lit model
// (lighting/hgrp_default_lit.wgsl). Transcribed from the motion-vector variants of the dump:
// DepthOnly b576 / b581 / b586 (_USE_DISTURB), HGBuffer b188, b196 (_NORMAL_MAP), b204
// (_USE_DISTURB).
//
//   streams   uvA = TEXCOORD0.xy; with _InParticle uvB = TEXCOORD0.zw and custom1 = TEXCOORD1,
//             else uvB = TEXCOORD1.xy and custom1 = 0
//   layer uv  rotate(uvA·w.x + uvB·w.y + speed.xy·t + speed.zw·custom) × ST; the main map
//             scrolls with custom1.x, the normal and disturb maps with custom1.y
//   alpha     pow(sat(Tint.a × vcol.a × TintColorAlpha × (main.a or main.r) × near fade),
//             DitherAlphaExp); kept where alpha > IGN(pixel × DitherTilling + frame offset)
//             (mode 1: 0.2·alpha·noise > DitherAlphaEdge)
//   color     Tint.rgb × vcol.rgb × TintColorIntensity × (main.rgb, or 1 when the alpha comes
//             from red) ÷ exposure when ignoring it, clamped to 0..1000; lit as the albedo with
//             _UseLighting, else emitted — the GBuffer still carries _Metallic / _Roughness,
//             so an emissive material keeps a faint dielectric reflection
//   normal    the vertex normal or the normal map, negated on back faces
//
// Engine globals read as their neutral values: the per-draw unity_Float4x5 parameters 0 (no
// instance color fade, no clock override), unity_LODFade 0, _GlobalMipBias 0.

fn hgrp_vfxditheralpha_layer_uv(
    uv_a: vec2<f32>,
    uv_b: vec2<f32>,
    weights: vec4<f32>,
    speed: vec4<f32>,
    custom: f32,
    rotate: vec4<f32>,
    st: vec4<f32>,
) -> vec2<f32> {
    let uv = uv_a * weights.x + uv_b * weights.y + speed.xy * time_data.time + speed.zw * custom;
    return hgrp_vfx_rotate(uv, rotate) * st.xy + st.zw;
}

@fragment
fn fs_main(input: HGRPLitEffectVaryings, @builtin(front_facing) front_facing: bool) -> @location(0) vec4<f32> {
    let p = hgrp_vfxditheralpha;
    let uv_a = input.texcoord0.xy;
    let uv_b = mix(input.texcoord1.xy, input.texcoord0.zw, p.in_particle);
    let custom1 = input.texcoord1 * p.in_particle;
    let vcol = mix(input.color, vec4<f32>(1.0), p.disable_vert_color);

    let disturb = hgrp_vfxditheralpha_disturb(uv_a, uv_b, custom1.y);
    let main_uv = hgrp_vfxditheralpha_layer_uv(
        uv_a,
        uv_b,
        p.main_uv_weights,
        p.main_uv_speed,
        custom1.x,
        p.main_uv_rotate,
        p.main_st,
    );
    let main = hgrp_vfx_as_alpha(textureSample(main_tex, base_sampler, main_uv + disturb), p.main_as_alpha);
    let normal = hgrp_vfxditheralpha_normal(input.world_normal, input.world_tangent, uv_a, uv_b, custom1.y);

    let view_depth = -(mvp.view_matrix * vec4<f32>(input.world_position, 1.0)).z;
    let coverage = p.tint_color.a * vcol.a * p.tint_alpha * main.a *
        hgrp_vfx_near_fade(view_depth, p.near_fade, p.use_near_fade);
    let alpha = pow(clamp(coverage, 0.0, 1.0), p.dither_exp);
    // Jimenez interleaved gradient noise over the pixel centre
    let noise = fract(
        52.982918 *
            fract(dot(input.position.xy * p.dither_tiling + vec2<f32>(scene_lighting.frame_params.x), vec2<f32>(0.06711056, 0.00583715))),
    );
    let keep = select(alpha - noise, 0.2 * alpha * noise - p.dither_edge, p.dither_mode > 0.5);
    if (keep - 1e-5 < 0.0) {
        discard;
    }

    let rgb = clamp(
        p.tint_color.rgb * vcol.rgb * p.tint_intensity * main.rgb * hgrp_vfx_exposure_scale(p.ignore_post_exposure),
        vec3<f32>(0.0),
        vec3<f32>(1000.0),
    );
    let surface = HGRPDefaultLitSurface(
        rgb * p.use_lighting,
        p.metallic,
        p.roughness,
        1.0,
        normalize(select(-normal, normal, front_facing)),
    );
    let view = normalize(mvp.camera_pos - input.world_position);
    let color = hgrp_default_lit(surface, view) + rgb * (1.0 - p.use_lighting);
    return hgrp_debug_view(vec4<f32>(color, 1.0), uv_a);
}
