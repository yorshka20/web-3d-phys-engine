// Vertex entry of VFXWater on a mesh renderer: the shared HGRP vertex stage, then the vertex
// offset (lighting/hgrp/vfxwater_vertex_offset.wgsl) added in world space, into the varyings of
// the lit effect shaders (core/hgrp_lit_effect.wgsl). TEXCOORD0/1 widen to (u, v, 0, 1); the
// vertex color is white (COLOR_0 of the converted effect meshes is not an authored color).
@vertex
fn vs_main(input: GLTFVertexInput) -> HGRPLitEffectVaryings {
    let base = hgrp_vertex_output(input);
    let morphed = gltf_morph(input.vertex_index, input.position, input.normal);
    let skin = gltf_skin_matrix(input.joints_0, input.weights_0);
    let normal_dir = (mvp.model_matrix * skin * vec4<f32>(morphed.normal, 0.0)).xyz;
    let texcoord0 = vec4<f32>(input.texcoord_0, 0.0, 1.0);
    let texcoord1 = vec4<f32>(input.texcoord_1, 0.0, 1.0);
    return hgrp_lit_effect_vertex(
        base.world_position + hgrp_vfxwater_vertex_offset(normal_dir, texcoord0, texcoord1),
        base.world_normal,
        vec4<f32>(0.0),
        texcoord0,
        texcoord1,
        vec4<f32>(1.0),
    );
}
