// Vertex entry of the distortion shaders (materials/HGRPVfxRefract.wgsl, HGRPVfxRadialBlur.wgsl)
// on a particle renderer: the particle shape expanded around its instance
// (core/particle_expand.wgsl), TEXCOORD0/1 from the renderer's vertex streams through the
// generated hgrp_particle_texcoords (material/hgrp/particle.ts), the particle color.
@vertex
fn vs_main(input: ParticleVertexInput) -> HGRPEffectVaryings {
    let particle = particle_expand(input);
    let texcoords = hgrp_particle_texcoords(input, particle);
    return hgrp_effect_vertex(
        particle.position_ws,
        texcoords.texcoord0,
        texcoords.texcoord1,
        input.inst_color,
    );
}
