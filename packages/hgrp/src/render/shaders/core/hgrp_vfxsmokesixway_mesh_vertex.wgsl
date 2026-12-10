// Vertex entry of VFXSmoke_SixWay on a mesh renderer: the shared HGRP vertex stage; TEXCOORD0/1
// widened to float4 as the effect reads them, white vertex color (the converted effect meshes'
// COLOR_0 is not authored).
@vertex
fn vs_main(input: GLTFVertexInput) -> HGRPVfxSmokeSixWayVaryings {
    let base = hgrp_vertex_output(input);
    var out: HGRPVfxSmokeSixWayVaryings;
    out.position = base.position;
    out.world_position = base.world_position;
    out.world_normal = base.world_normal;
    out.texcoord0 = vec4<f32>(input.texcoord_0, 0.0, 1.0);
    out.texcoord1 = vec4<f32>(input.texcoord_1, 0.0, 1.0);
    out.color = vec4<f32>(1.0);
    return out;
}
