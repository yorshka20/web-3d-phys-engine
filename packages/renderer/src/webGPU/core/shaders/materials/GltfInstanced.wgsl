// A glTF material drawn once per instance of an InstanceBatch (frame/types.ts MESH_INSTANCE):
// the world matrix comes from the instance record instead of the draw's MVP block, whose
// model matrix is identity here. With an atlas, the instance's cell is laid over the base
// color through the second UV set. Shaded by the scene's Default Lit model (key light and the
// baked environment, lighting/hgrp_default_lit.wgsl); a ghost batch is that colour tinted and
// see-through.

struct InstanceInput {
    @location(8) row0: vec4<f32>,
    @location(9) row1: vec4<f32>,
    @location(10) row2: vec4<f32>,
    @location(11) params: vec4<f32>,
}

struct InstanceBatchUniforms {
    // x: columns, y: rows, z: 1 when the batch has an atlas
    atlas: vec4<f32>,
    // rgb: the tint a ghost batch's colour turns toward; a: its opacity, 0 for a solid batch
    ghost: vec4<f32>,
    // x: what the flow material's speeds are multiplied by
    flow: vec4<f32>,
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
    if material.alpha_cutoff > 0.0 && base_color.a < material.alpha_cutoff {
        discard;
    }

    // The ORM map: occlusion, roughness, metallic in R, G, B
    let orm = textureSample(metallic_roughness_texture, metallic_roughness_sampler, input.uv0);
    let occlusion = textureSample(occlusion_texture, occlusion_sampler, input.uv0).r;
    let tangent_normal = (textureSample(normal_texture, normal_sampler, input.uv0).xyz * 2.0 - 1.0) *
        vec3<f32>(material.normal_scale, material.normal_scale, 1.0);
    let tbn = mat3x3<f32>(
        normalize(input.world_tangent),
        normalize(input.world_bitangent),
        normalize(input.world_normal),
    );
    var surface: HGRPDefaultLitSurface;
    surface.albedo = base_color.rgb;
    surface.metallic = orm.b * material.metallic_factor;
    surface.roughness = clamp(orm.g * material.roughness_factor, 0.02, 1.0);
    surface.occlusion = mix(1.0, occlusion, material.occlusion_strength);
    surface.normal = normalize(tbn * normalize(tangent_normal));
    let view = normalize(mvp.camera_pos - input.world_position);
    let emissive = textureSample(emissive_texture, emissive_sampler, input.uv0).rgb *
        material.emissive_factor;
    let color = hgrp_default_lit(surface, view) + emissive;

    if batch.ghost.a > 0.0 {
        return vec4<f32>(mix(color, batch.ghost.rgb, 0.6), batch.ghost.a);
    }
    return vec4<f32>(color, base_color.a);
}
