// Vertex entry of VFXFakeVolumeFog (mesh renderers only): the shared HGRP vertex stage; the
// fragment stage reads only the world position.
@vertex
fn vs_main(input: GLTFVertexInput) -> HGRPVfxFakeVolumeFogVaryings {
    let base = hgrp_vertex_output(input);
    var out: HGRPVfxFakeVolumeFogVaryings;
    out.position = base.position;
    out.world_position = base.world_position;
    return out;
}
