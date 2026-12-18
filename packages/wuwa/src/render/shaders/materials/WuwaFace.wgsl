// MSM_ToonFace with UseSDFShadow (M_Char_Com's face permutations): the lit term is the face SDF
// (MaskTex, its x and w averaged) against the key light's angle to the head's forward axis, in the
// head joint's posed frame, so the shadow line turns with the head and not with the normals. The
// map is authored for a light on one side and mirrored in u for the other. Skin throughout, so
// the shadow color is SkinSubsurfaceColor pulled toward the ramp's skin row.

@fragment
fn fs_main(input: GLTFVertexOutput) -> @location(0) vec4<f32> {
    let main = textureSample(main_tex, main_tex_sampler, input.uv0);
    let skin = wuwa_skin_factor(input.color);
    let n = normalize(input.world_normal);
    let l = key_light_dir();

    let head = wuwa_head_light(l);
    // Light from the head's +X side reads the map mirrored
    let u = select(input.uv0.x, 1.0 - input.uv0.x, head.x > 0.0);
    let sdf_texel = textureSample(mask_tex, mask_tex_sampler, vec2<f32>(u, input.uv0.y));
    let sdf = (sdf_texel.x + sdf_texel.w) * 0.5;
    // Straight ahead lights the whole face, side-on half of it, from behind none
    let threshold = 0.5 - 0.5 * head.y;
    let smoothness = max(wuwa_material.sdf_smoothness, 1e-4);
    var lit = smoothstep(threshold - smoothness, threshold + smoothness, sdf);
    if wuwa_material.use_sdf_shadow < 0.5 {
        lit = wuwa_lit_from_terms(wuwa_toon_terms(n, l, 1.0));
    }
    lit = lit * sample_character_shadow(input.world_position, n, input.position.xy);

    let base = wuwa_desaturate(wuwa_base_color(main, skin), wuwa_material.desaturation);
    let shadow_color = wuwa_shadow_color(wuwa_material.solid_shadow_ramp_position, skin);
    return vec4<f32>(wuwa_toon_combine(base, shadow_color, lit, n), 1.0);
}
