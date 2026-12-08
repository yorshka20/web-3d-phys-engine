// Vertex entry of VFXDecal (materials/HGRPVfxDecal.wgsl) on a particle system
// (_USE_IN_PARTICLE): the DecalMesh cube expanded around its particle (core/particle_expand.wgsl),
// the box built as the reference builds it from the renderer's vertex streams — center, size
// (xyz) and custom1.xyz, packed into TEXCOORD0..2 (render/material/particle.ts) — and the particle's
// orientation. The reference takes the box axes from the mesh's normal and tangent turned with
// the particle; DecalMesh's are its +x and +y, so they are the particle rotation's own columns.
// The particle color tints the base color.
@vertex
fn vs_main(input: ParticleVertexInput) -> HGRPEffectVaryings {
    let particle = particle_expand(input);
    let streams = hgrp_particle_texcoords(input, particle);
    let center = streams.texcoord0.xyz;
    let size = vec3<f32>(streams.texcoord0.w, streams.texcoord1.xy);
    let rotation = particle_alignment_basis(
        i32(round(particle_batch.flip_alignment.w)),
        input.inst_position,
        input.inst_velocity,
    ) * particle_rotation(input.inst_rotation);
    return hgrp_vfxdecal_vertex(
        particle.position_ws,
        HGRPVfxDecalBox(
            mat3x3<f32>(rotation[0] * size.x, rotation[1] * size.y, rotation[2] * size.z),
            center,
        ),
        vec4<f32>(streams.texcoord1.zw, streams.texcoord2.x, 0.0),
        particle.color,
    );
}

fn hgrp_vfxdecal_custom(custom: vec4<f32>) -> HGRPVfxDecalCustom {
    let p = hgrp_vfxdecal;
    return HGRPVfxDecalCustom(
        custom.x,
        custom.y,
        custom.y,
        custom.y,
        custom.y,
        p.dissolve_schedule_offset + custom.z,
    );
}
