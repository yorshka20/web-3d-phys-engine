// Include core constants

// @vertex
// fn vs_main(input: VertexInput) -> VertexOutput {
//     var output: VertexOutput;
    
//     // Skeletal animation transform (when weights are present)
//     var local_position = vec4<f32>(input.position, 1.0);
//     var local_normal = vec4<f32>(input.normal, 0.0);
//     var local_tangent = vec4<f32>(input.tangent.xyz, 0.0);

//     if input.weights_0.x > 0.0 {
//         let skinned_matrix = input.weights_0.x * joints.matrices[input.joints_0.x] + input.weights_0.y * joints.matrices[input.joints_0.y] + input.weights_0.z * joints.matrices[input.joints_0.z] + input.weights_0.w * joints.matrices[input.joints_0.w];

//         local_position = skinned_matrix * local_position;
//         local_normal = skinned_matrix * local_normal;
//         local_tangent = skinned_matrix * local_tangent;
//     }
    
//     // Transform to world space
//     let world_position = mvp.model_matrix * local_position;
//     output.world_position = world_position.xyz;
    
//     // Clip-space position
//     output.position = mvp.projection_matrix * mvp.view_matrix * world_position;
    
//     // Transform the normal and tangent to world space
//     output.world_normal = normalize((mvp.normal_matrix * local_normal).xyz);
//     output.world_tangent = normalize((mvp.model_matrix * local_tangent).xyz);
//     output.world_bitangent = cross(output.world_normal, output.world_tangent) * input.tangent.w;
    
//     // Pass through UVs and color
//     output.uv0 = input.texcoord_0;
//     output.uv1 = input.texcoord_1;
//     output.color = input.color_0;

//     return output;
// }

@vertex
fn vs_main(input: GLTFVertexInput) -> GLTFVertexOutput {
    var output: GLTFVertexOutput;
    
    // Transform straight to world space (no skeletal animation)
    let world_position = mvp.model_matrix * vec4<f32>(input.position, 1.0);
    output.world_position = world_position.xyz;
    
    // Clip-space position
    output.position = mvp.projection_matrix * mvp.view_matrix * world_position;
    
    // Transform the normal and tangent to world space
    output.world_normal = normalize((mvp.normal_matrix * vec4<f32>(input.normal, 0.0)).xyz);
    
    // Handle the tangent (when present)
    if length(input.tangent.xyz) > 0.0 {
        output.world_tangent = normalize((mvp.model_matrix * vec4<f32>(input.tangent.xyz, 0.0)).xyz);
        output.world_bitangent = cross(output.world_normal, output.world_tangent) * input.tangent.w;
    } else {
        // Default tangent space
        output.world_tangent = vec3<f32>(1.0, 0.0, 0.0);
        output.world_bitangent = vec3<f32>(0.0, 0.0, 1.0);
    }
    
    // Pass through UVs and color
    output.uv0 = input.texcoord_0;
    output.uv1 = input.texcoord_1;
    output.color = input.color_0;

    return output;
}

@fragment
fn fs_main(input: GLTFVertexOutput) -> @location(0) vec4<f32> {
    // Sample the base color texture
    var base_color = textureSample(base_color_texture, base_color_sampler, input.uv0);
    base_color = base_color * material.base_color_factor * input.color;
    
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