// The opacity a masked main pass tests against OpacityMaskClipValue (M_CharV2_Com's MaskedOpacity
// in the 3.6 dump). Fur cards (UseFurry) draw their strands from Fur_Tex on UE's UV2, which the
// cook writes to TEXCOORD_1 on their vertices (alpha at most 0.25); UseMainTexAlpha multiplies in
// TypeMask.x x OpacityIntensity.
// UE adds a screen dither of mean 0.5 to both terms and lets TAA blend the noise; the dither is
// taken at its mean, so the strands cut where their expected coverage crosses the clip value.

// Whether a surface texel is a fur card's: by its vertex alpha (UseVertexColor)
fn wuwa_is_fur_card(color: vec4<f32>) -> bool {
    return mix(1.0, color.a, wuwa_material.use_vertex_color) <= 0.25;
}

fn wuwa_fur_alpha(input: GLTFVertexOutput, fur_card: bool, front_facing: bool) -> f32 {
    // Sampled ahead of every branch on varyings: the bias needs uniform control flow
    let strand = textureSampleBias(
        fur_tex,
        fur_tex_sampler,
        input.uv1 * vec2<f32>(wuwa_material.fur_tex_u, wuwa_material.fur_uv_scale),
        wuwa_material.fur_tex_bias,
    ).x;
    if wuwa_material.use_furry < 0.5 || !fur_card {
        return 1.0;
    }

    let view_dir = normalize(mvp.camera_pos - input.world_position);
    let root = mix(1.0, input.color.r, wuwa_material.fur_blend_use_vertex_r_fade);
    var edge_on = 1.0;
    if wuwa_material.use_tangent_clip >= 0.5 {
        // UE's cross(N, T) of its left-handed frame is cross(T, N) in the engine's, the cook's
        // axis swap being a reflection
        let face = select(-1.0, 1.0, front_facing);
        let across = dot(cross(input.world_tangent * face, input.world_normal), view_dir);
        let lo = wuwa_material.tangent_clip_min;
        edge_on = wuwa_smooth01(clamp((across - lo) / max(wuwa_material.tangent_clip_max - lo, 1e-4), 0.0, 1.0));
    }
    let range = clamp(
        abs(dot(input.world_normal, view_dir)) * wuwa_material.fur_range_step +
            wuwa_material.fur_range_step_offset,
        0.0,
        1.0,
    );
    return mix(1.0, edge_on, root) * (1.0 - root * range) * strand * wuwa_material.fur_alpha_intensity;
}

// `own_alpha` is the opacity without fur: MainTex.a on M_Char_Com, TypeMask.x x OpacityIntensity on
// M_CharV2_Com
fn wuwa_opacity(input: GLTFVertexOutput, own_alpha: f32, fur_card: bool, front_facing: bool) -> f32 {
    let fur = wuwa_fur_alpha(input, fur_card, front_facing);
    if wuwa_material.use_furry < 0.5 && wuwa_material.use_main_tex_alpha < 0.5 {
        return own_alpha;
    }
    let type_alpha = textureSample(type_mask_tex, type_mask_tex_sampler, input.uv0).x;
    return fur * mix(1.0, type_alpha * wuwa_material.opacity_intensity, wuwa_material.use_main_tex_alpha);
}
