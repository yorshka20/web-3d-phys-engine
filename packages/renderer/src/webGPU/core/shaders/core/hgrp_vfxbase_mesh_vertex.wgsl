// Vertex entry of VFXBaseV2 on a mesh renderer: the shared HGRP vertex stage (glTF layout,
// skinning, morphs), then the effect's own (materials/HGRPVfxBase.wgsl hgrp_vfxbase_vertex).
// The game's shader reads TEXCOORD0/1 as float4; a mesh feeds a float2 UV, which the input
// assembler widens to (u, v, 0, 1). The vertex color is white: COLOR_0 of the converted effect
// meshes is not an authored color (every vertex of the ink sword's quads carries (0.5, 0, 0.5, 1)).
@vertex
fn vs_main(input: GLTFVertexInput) -> HGRPVfxBaseVaryings {
    let base = hgrp_vertex_output(input);
    let morphed = gltf_morph(input.vertex_index, input.position, input.normal);
    let skin = gltf_skin_matrix(input.joints_0, input.weights_0);
    let normal_dir = (mvp.model_matrix * skin * vec4<f32>(morphed.normal, 0.0)).xyz;
    return hgrp_vfxbase_vertex(
        base.world_position,
        base.world_normal,
        normal_dir,
        vec4<f32>(input.texcoord_0, 0.0, 1.0),
        vec4<f32>(input.texcoord_1, 0.0, 1.0),
        vec4<f32>(1.0),
    );
}
