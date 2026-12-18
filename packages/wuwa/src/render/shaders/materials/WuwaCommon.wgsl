// MSM_ToonCommon and MSM_ToonHair (M_Char_Com / M_CharV2_Com): cloth, body and hair. The base
// color takes the toon specular (always on hair, behind UseToonSpecular elsewhere) and the mask's
// shadow-color switch; the lit term is the biased half-Lambert smoothstepped about ShadowProcess,
// darkened by the character's own shadow; the shadow color comes from the ramp.

@fragment
fn fs_main(input: GLTFVertexOutput) -> @location(0) vec4<f32> {
    let main = textureSample(main_tex, main_tex_sampler, input.uv0);
    let mask = wuwa_toon_mask(input.uv0);
    wuwa_alpha_clip(main.a);

    let n = wuwa_shading_normal(
        input.world_normal,
        input.world_tangent,
        input.world_bitangent,
        input.uv0,
    );
    let view_dir = normalize(mvp.camera_pos - input.world_position);
    let l = key_light_dir();
    let skin = wuwa_skin_factor(input.color);

    var base = wuwa_base_color(main, skin);
    if WUWA_HAIR || wuwa_material.use_toon_specular >= 0.5 {
        base = base + vec3<f32>(wuwa_toon_specular(n, view_dir, mask.x));
    }
    base = base * mix(wuwa_material.shadow_color_dark, wuwa_material.shadow_color_bright, mask.z);
    base = wuwa_desaturate(base, wuwa_material.desaturation);

    let terms = wuwa_toon_terms(n, l, mask.y);
    let shadow_color = wuwa_shadow_color(wuwa_ramp_u(terms), skin);
    let self_shadow = sample_character_shadow(input.world_position, n, input.position.xy);
    let lit = wuwa_lit_from_terms(terms) * self_shadow;

    // The emission mask is MainTex's alpha where UseMainTexA is on, the mask's w elsewhere
    let emission_mask = select(mask.w, main.a, wuwa_material.use_main_tex_alpha_emission >= 0.5);
    let emission = wuwa_material.emission_color.rgb * base * emission_mask;

    return vec4<f32>(wuwa_toon_combine(base, shadow_color, lit, n) + emission, 1.0);
}
