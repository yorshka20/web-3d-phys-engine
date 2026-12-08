// Vertex entry of VFXDecal (materials/HGRPVfxDecal.wgsl) on a mesh renderer: the shared HGRP
// vertex stage, the box being the draw's model matrix, untinted; the layers scroll by the
// material's own custom-data values.
@vertex
fn vs_main(input: GLTFVertexInput) -> HGRPEffectVaryings {
    let base = hgrp_vertex_output(input);
    let m = mvp.model_matrix;
    return hgrp_vfxdecal_vertex(
        base.world_position,
        HGRPVfxDecalBox(mat3x3<f32>(m[0].xyz, m[1].xyz, m[2].xyz), m[3].xyz),
        vec4<f32>(0.0),
        vec4<f32>(1.0),
    );
}

fn hgrp_vfxdecal_custom(custom: vec4<f32>) -> HGRPVfxDecalCustom {
    let p = hgrp_vfxdecal;
    return HGRPVfxDecalCustom(
        p.main_custom,
        p.mask_custom,
        p.blend_custom,
        p.disturb_custom,
        p.dissolve_custom.z,
        p.dissolve_schedule_offset,
    );
}
