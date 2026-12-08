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
    return gltf_shade(input, base_color);
}
