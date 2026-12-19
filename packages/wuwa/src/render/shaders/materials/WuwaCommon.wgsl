// MSM_ToonCommon and MSM_ToonHair (M_Char_Com / M_CharV2_Com): cloth, body and hair. The base
// color takes the PBR block on cloth and body (UsePBR: specular, EnvBRDF, matcap), the toon
// specular (always on hair, behind UseToonSpecular elsewhere) and the mask's shadow-color switch;
// the lit term is the biased half-Lambert smoothstepped about ShadowProcess; the character's own
// shadow dims the result; the shadow color comes from the ramp.

@fragment
fn fs_main(input: GLTFVertexOutput, @builtin(front_facing) front_facing: bool) -> @location(0) vec4<f32> {
    let main = textureSample(main_tex, main_tex_sampler, input.uv0);
    let mask = wuwa_toon_mask(input.uv0);
    wuwa_alpha_clip(wuwa_opacity(input, main.a, wuwa_is_fur_card(input.color), front_facing));

    let n = wuwa_shading_normal(
        input.world_normal,
        input.world_tangent,
        input.world_bitangent,
        input.uv0,
    );
    let view_dir = normalize(mvp.camera_pos - input.world_position);
    let l = wuwa_key_light();
    let skin = wuwa_skin_factor(input.color, input.uv0, wuwa_material.use_type_mask >= 0.5);

    // Hair keeps its shadow mask in the toon mask whatever UseMainTexA says (PS_HAIR)
    let shadow_mask = select(wuwa_shadow_mask(main.a, mask.y), mask.y, WUWA_HAIR);
    var terms = wuwa_toon_terms(n, l, shadow_mask);
    if !WUWA_HAIR {
        terms = wuwa_view_terminator(terms, n, l, view_dir);
    }
    let albedo_tinted = wuwa_base_color(main, skin);
    var base = albedo_tinted;
    var metal_emission = vec3<f32>(0.0);
    if !WUWA_HAIR {
        let type_id = textureSample(type_mask_tex, type_mask_tex_sampler, input.uv0).x;
        let pbr = wuwa_com_pbr(
            albedo_tinted,
            n,
            view_dir,
            l,
            input.world_position,
            input.uv0,
            skin,
            type_id,
            wuwa_lit_edge(terms),
        );
        base = pbr.color;
        metal_emission = pbr.emission;
    }
    if WUWA_HAIR || wuwa_material.use_toon_specular >= 0.5 {
        base = base + vec3<f32>(wuwa_toon_specular(n, view_dir, mask.x));
    }
    base = base * mix(wuwa_material.shadow_color_dark, wuwa_material.shadow_color_bright, mask.z);
    base = wuwa_desaturate(base, wuwa_material.desaturation);

    let ramp_u = wuwa_ramp_u(terms);
    let ramp_weight = wuwa_ramp_weight(input.uv0);
    let shadow_color = wuwa_shadow_color(ramp_u, skin, ramp_weight);
    let albedo = wuwa_lit_albedo(base, ramp_u, skin, ramp_weight * wuwa_lit_ramp_coverage(skin));
    let self_shadow = sample_character_shadow(input.world_position, n, input.position.xy);
    let lit = wuwa_lit_from_terms(terms);

    // The emission mask is MainTex's alpha where UseMainTexA is on, the mask's w elsewhere
    // MainTex's alpha decodes above DecodeSpecThreshold only: below it the alpha is the texture's
    // other data, so an opaque texture does not glow
    let alpha_emission = clamp(
        (main.a * wuwa_material.opacity_intensity - wuwa_material.decode_spec_threshold) /
            max(1.0 - wuwa_material.decode_spec_threshold, 1e-4),
        0.0,
        1.0,
    );
    let emission_mask = select(mask.w, alpha_emission, wuwa_material.use_main_tex_alpha_emission >= 0.5);
    let emission = wuwa_emission(albedo_tinted, emission_mask) + metal_emission;

    let rim = wuwa_toon_rim(input.position, input.world_position, n, albedo, self_shadow);
    // M_Char_Com has no regions: the fifth stands for all of it. Hair has no translucent cloth
    let transmission = wuwa_cloth_transmission(
        main.a * wuwa_material.opacity_intensity,
        5.0,
        normalize(input.world_normal),
        l,
        view_dir,
    );
    let shaded = wuwa_toon_combine_through(
        albedo,
        shadow_color,
        lit,
        self_shadow,
        wuwa_ambient_occlusion(terms),
        transmission,
    );
    return vec4<f32>(shaded + emission + rim, 1.0);
}
