// A glTF material drawn once per instance of an InstanceBatch (frame/types.ts MESH_INSTANCE):
// the world matrix comes from the instance record instead of the draw's MVP block, whose
// model matrix is identity here. With an atlas, the instance's cell is laid over the base
// color through the second UV set.

struct InstanceInput {
    @location(8) row0: vec4<f32>,
    @location(9) row1: vec4<f32>,
    @location(10) row2: vec4<f32>,
    @location(11) params: vec4<f32>,
}

struct InstanceBatchUniforms {
    // x: columns, y: rows, z: 1 when the batch has an atlas
    atlas: vec4<f32>,
}

@group(1) @binding(1) var<uniform> batch: InstanceBatchUniforms;
@group(1) @binding(2) var atlas_texture: texture_2d<f32>;
@group(1) @binding(3) var atlas_sampler: sampler;

@vertex
fn vs_main(input: GLTFVertexInput, instance: InstanceInput) -> GLTFVertexOutput {
    var output: GLTFVertexOutput;

    let local = vec4<f32>(input.position, 1.0);
    let world_position = vec3<f32>(dot(instance.row0, local), dot(instance.row1, local), dot(instance.row2, local));
    output.world_position = world_position;
    output.position = mvp.projection_matrix * mvp.view_matrix * vec4<f32>(world_position, 1.0);

    // Rotation and uniform scale only (MESH_INSTANCE): the linear part carries normals too
    let linear = transpose(mat3x3<f32>(instance.row0.xyz, instance.row1.xyz, instance.row2.xyz));
    output.world_normal = normalize(linear * input.normal);
    if length(input.tangent.xyz) > 0.0 {
        output.world_tangent = normalize(linear * input.tangent.xyz);
        output.world_bitangent = cross(output.world_normal, output.world_tangent) * input.tangent.w;
    } else {
        output.world_tangent = vec3<f32>(1.0, 0.0, 0.0);
        output.world_bitangent = vec3<f32>(0.0, 0.0, 1.0);
    }

    output.uv0 = input.texcoord_0;
    output.uv1 = input.texcoord_1;
    if batch.atlas.z > 0.0 {
        let columns = batch.atlas.x;
        let cell = instance.params.x;
        let corner = vec2<f32>(cell - columns * floor(cell / columns), floor(cell / columns));
        output.uv1 = (corner + input.texcoord_1) / batch.atlas.xy;
    }
    output.color = input.color_0;
    output.rest_position = input.position;
    output.rest_normal = input.normal;
    output.rest_tangent = input.tangent;
    return output;
}

@fragment
fn fs_main(input: GLTFVertexOutput) -> @location(0) vec4<f32> {
    var base_color = textureSample(base_color_texture, base_color_sampler, input.uv0);
    let cell = textureSample(atlas_texture, atlas_sampler, input.uv1);
    if batch.atlas.z > 0.0 {
        base_color = vec4<f32>(mix(base_color.rgb, cell.rgb, cell.a), base_color.a);
    }
    base_color = base_color * material.base_color_factor * input.color;
    return gltf_shade(input, base_color);
}
