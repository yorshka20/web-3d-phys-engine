// MSM_ToonFace with UseSDFShadow (M_Char_Com's face permutations): the lit term is the face SDF
// (MaskTex, its x and w averaged) against the key light's angle to the head's forward axis, in the
// head joint's posed frame, so the shadow line turns with the head and not with the normals. The
// map is authored for a light on one side and mirrored in u for the other.

@fragment
fn fs_main(input: GLTFVertexOutput) -> @location(0) vec4<f32> {
    let main = textureSample(main_tex, main_tex_sampler, input.uv0);
    // Skin from TypeMask.x under UseTypeMask (some faces carry vertex color R = 0 throughout),
    // vertex color R otherwise; an M_CharV2_Com face takes the vertex color R region instead
    let region = floor(min(input.color.r, 0.99) * 5.0);
    let v2_skin = select(
        0.0,
        1.0,
        region + 0.5 >= wuwa_material.region_skin_fresnel.x &&
            wuwa_material.region_skin_fresnel.y >= region - 0.5,
    );
    let skin = select(
        wuwa_skin_factor(input.color, input.uv0, wuwa_material.use_type_mask >= 0.5),
        v2_skin,
        wuwa_material.face_v2 >= 0.5,
    );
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
    let self_shadow = sample_character_shadow(input.world_position, n, input.position.xy);
    lit = lit * self_shadow;
    // The face under the bangs' shadow (the FS pass's stamp) is shaded wholly in shadow
    if WUWA_FACE_SHADOWED {
        lit = 0.0;
    }

    let base = wuwa_desaturate(wuwa_base_color(main, skin), wuwa_material.desaturation);
    // UseFaceRamp (the face permutation with Ramp and TypeMask): GBufferB is the skin shadow color
    // pulled toward the ramp by RampInt, at a u from the SDF map's z and the light's turn behind
    // the head, (1 - head.y) / 2; GBufferC is the tinted base alone
    let behind = (1.0 - head.y) * 0.5;
    let sdf_z = sdf_texel.z;
    let face_gradient = select(1.0 - pow(sdf_z, 1.5), 1.0, sdf_z <= 3e-8);
    let ramp_u = 1.0 + 0.5 * (behind - face_gradient) - wuwa_material.shadow_process;
    let shadow_color = wuwa_shadow_color(ramp_u, skin, wuwa_material.ramp_int);
    let albedo = base;
    let rim = wuwa_toon_rim(input.position, input.world_position, n, albedo, self_shadow);
    return vec4<f32>(wuwa_toon_combine(albedo, shadow_color, lit, n) + rim, 1.0);
}
