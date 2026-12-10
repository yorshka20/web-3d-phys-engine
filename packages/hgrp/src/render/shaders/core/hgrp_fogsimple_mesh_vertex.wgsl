// Vertex entry of FogSimple (mesh renderers only): the shared HGRP vertex stage (glTF layout,
// skinning, morphs) and the UV the fragment stage reads.
@vertex
fn vs_main(input: GLTFVertexInput) -> HGRPFogSimpleVaryings {
    let base = hgrp_vertex_output(input);
    var out: HGRPFogSimpleVaryings;
    out.position = base.position;
    out.world_position = base.world_position;
    out.world_normal = base.world_normal;
    out.uv0 = input.texcoord_0;
    return out;
}
