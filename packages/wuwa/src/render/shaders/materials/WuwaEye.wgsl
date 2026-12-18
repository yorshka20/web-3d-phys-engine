// M_Char_Eye: the iris and the eye white, nearly unlit. The iris darkens toward its ShadowColor as
// the key light turns behind the head (in the head joint's frame, as the face shadow reads it) and
// carries the HeightLightMap highlight, HeightLightColor (rgb, w intensity) on top. The parallax,
// the moving highlight shapes and the eye SDF are not ported.

@fragment
fn fs_main(input: GLTFVertexOutput) -> @location(0) vec4<f32> {
    let main = textureSample(main_tex, main_tex_sampler, input.uv0);
    wuwa_alpha_clip(main.a);
    let n = normalize(input.world_normal);
    let head = wuwa_head_light(key_light_dir());
    let lit = smoothstep(-0.3, 0.3, head.y) *
        sample_character_shadow(input.world_position, n, input.position.xy);
    let shade = mix(wuwa_material.eye_shadow_color.rgb, vec3<f32>(1.0), lit);
    let highlight = textureSample(height_light_tex, height_light_tex_sampler, input.uv0).rgb *
        wuwa_material.height_light_color.rgb * wuwa_material.height_light_color.w;
    let color = main.rgb * shade * scene_lighting.light_color.rgb + highlight;
    return vec4<f32>(color, 1.0);
}
