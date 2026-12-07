// Vertex entry of the distortion shaders (materials/HGRPVfxRefract.wgsl, HGRPVfxRadialBlur.wgsl)
// and of VFXDecal's box (HGRPVfxDecal.wgsl) on a mesh renderer: the shared HGRP vertex stage, then the material's hgrp_effect_vertex. The
// game's shader reads TEXCOORD0/1 as float4; a mesh feeds float2 UVs, which the input assembler
// widens to (u, v, 0, 1). The vertex color is white, as for VFXBaseV2's meshes: COLOR_0 of the
// converted effect meshes is not an authored color.
@vertex
fn vs_main(input: GLTFVertexInput) -> HGRPEffectVaryings {
    let base = hgrp_vertex_output(input);
    return hgrp_effect_vertex(
        base.world_position,
        vec4<f32>(input.texcoord_0, 0.0, 1.0),
        vec4<f32>(input.texcoord_1, 0.0, 1.0),
        vec4<f32>(1.0),
    );
}
