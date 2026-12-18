// M_Char_Eye: the iris and the eye white, nearly unlit. The iris darkens toward its ShadowColor as
// the key light turns behind the head (in the head joint's frame, as the face shadow reads it).
// HeightLightMap is not a color laid over the eye's uv: it is a mask atlas (R, B) that the game
// samples, clamped, at a uv moved and rotated to where the highlight sits, taking its B channel
// times LightEmissiveInt as a white emissive dot; the EM-driven HeightLight_Color glint, the
// parallax and the eye SDF go with it. This shader carries none of them.

@fragment
fn fs_main(input: GLTFVertexOutput) -> @location(0) vec4<f32> {
    // UseDifferentColorEyes: MainTex holds an iris per eye, read at UE's UV2 (glb TEXCOORD_1 on
    // these eyes, the cook's contract)
    let main_uv = select(input.uv0, input.uv1, wuwa_material.eye_different_colors >= 0.5);
    let main = textureSample(main_tex, main_tex_sampler, main_uv);
    wuwa_alpha_clip(main.a);
    let n = normalize(input.world_normal);
    let head = wuwa_head_light(key_light_dir());
    let lit = smoothstep(-0.3, 0.3, head.y) *
        sample_character_shadow(input.world_position, n, input.position.xy);
    let shade = mix(wuwa_material.eye_shadow_color.rgb, vec3<f32>(1.0), lit);
    let color = main.rgb * shade * scene_lighting.light_color.rgb;
    return vec4<f32>(color, 1.0);
}
