// Vertex entry of VFXWater on a particle renderer: the particle shape expanded around its
// instance (core/particle_expand.wgsl), the vertex offset along its world normal, TEXCOORD0/1
// from the renderer's vertex streams (material/hgrp/particle.ts), the particle color.
@vertex
fn vs_main(input: ParticleVertexInput) -> HGRPLitEffectVaryings {
    let particle = particle_expand(input);
    let texcoords = hgrp_particle_texcoords(input, particle);
    return hgrp_lit_effect_vertex(
        particle.position_ws +
            hgrp_vfxwater_vertex_offset(particle.normal_ws, texcoords.texcoord0, texcoords.texcoord1),
        particle.normal_ws,
        vec4<f32>(0.0),
        texcoords.texcoord0,
        texcoords.texcoord1,
        input.inst_color,
    );
}
