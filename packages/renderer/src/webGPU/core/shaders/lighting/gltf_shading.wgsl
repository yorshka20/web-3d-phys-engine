// The glTF PBR shading of a surface whose base color is already resolved: alpha test, the
// metallic-roughness, normal, occlusion and emissive maps, and the fixed light rig. Shared by
// the material's own shader and its instanced draw (materials/GltfInstanced.wgsl), which
// resolves the base color differently.
fn gltf_shade(input: GLTFVertexOutput, base_color: vec4<f32>) -> vec4<f32> {
    // Alpha test
    if material.alpha_cutoff > 0.0 && base_color.a < material.alpha_cutoff {
        discard;
    }
    
    // Sample the metallic-roughness texture (R = unused, G = roughness, B = metallic)
    let metallic_roughness = textureSample(metallic_roughness_texture, metallic_roughness_sampler, input.uv0);
    let metallic = metallic_roughness.b * material.metallic_factor;
    let roughness = metallic_roughness.g * material.roughness_factor;
    
    // Normal map
    let normal_sample = textureSample(normal_texture, normal_sampler, input.uv0);
    let normal_map = normalize(normal_sample.xyz * 2.0 - 1.0) * vec3<f32>(material.normal_scale, material.normal_scale, 1.0);
    
    // Build the TBN matrix and transform the normal to world space
    let TBN = mat3x3<f32>(
        normalize(input.world_tangent),
        normalize(input.world_bitangent),
        normalize(input.world_normal)
    );
    let world_normal = normalize(TBN * normal_map);
    
    // Occlusion map
    let occlusion = textureSample(occlusion_texture, occlusion_sampler, input.uv0).r;
    let ao = mix(1.0, occlusion, material.occlusion_strength);
    
    // Emission
    let emissive = textureSample(emissive_texture, emissive_sampler, input.uv0).rgb * material.emissive_factor;
    
    // PBR lighting
    let view_dir = normalize(mvp.camera_pos - input.world_position);
    
    // Multi-directional light setup
    let main_light_dir = normalize(MAIN_LIGHT_DIRECTION);
    let fill_light_dir = normalize(FILL_LIGHT_DIRECTION);
    let back_light_dir = normalize(BACK_LIGHT_DIRECTION);
    
    // Key light
    let NdotL_main = max(dot(world_normal, main_light_dir), 0.0);
    let NdotV = max(dot(world_normal, view_dir), 0.0);
    let half_dir_main = normalize(main_light_dir + view_dir);
    let NdotH_main = max(dot(world_normal, half_dir_main), 0.0);
    let VdotH_main = max(dot(view_dir, half_dir_main), 0.0);
    
    // Fresnel reflectance
    let f0 = mix(vec3<f32>(0.04), base_color.rgb, metallic);
    let fresnel = f0 + (1.0 - f0) * pow(1.0 - VdotH_main, 5.0);
    
    // Distribution function (GGX)
    let alpha = roughness * roughness;
    let alpha2 = alpha * alpha;
    let denom = NdotH_main * NdotH_main * (alpha2 - 1.0) + 1.0;
    let distribution = alpha2 / (PI * denom * denom);
    
    // Geometry function (Smith)
    let k = (roughness + 1.0) * (roughness + 1.0) / 8.0;
    let gl = NdotL_main / (NdotL_main * (1.0 - k) + k);
    let gv = NdotV / (NdotV * (1.0 - k) + k);
    let geometry = gl * gv;
    
    // Specular reflection
    let specular = distribution * geometry * fresnel / (4.0 * NdotL_main * NdotV + 0.001);
    
    // Diffuse reflection
    let kd = (1.0 - fresnel) * (1.0 - metallic);
    let diffuse = kd * base_color.rgb / PI;
    
    // Key light contribution
    let main_light_contribution = (diffuse + specular) * NdotL_main * MAIN_LIGHT_INTENSITY;
    
    // Fill light contribution (simplified)
    let NdotL_fill = max(dot(world_normal, fill_light_dir), 0.0);
    let fill_light_contribution = diffuse * NdotL_fill * FILL_LIGHT_INTENSITY;
    
    // Back light contribution (simplified)
    let NdotL_back = max(dot(world_normal, back_light_dir), 0.0);
    let back_light_contribution = diffuse * NdotL_back * BACK_LIGHT_INTENSITY;
    
    // Ambient light
    let ambient = base_color.rgb * ENVIRONMENT_LIGHT_INTENSITY;
    
    // Final color
    let color = (main_light_contribution + fill_light_contribution + back_light_contribution) * ao + ambient + emissive;

    return vec4<f32>(color, base_color.a);
}
