// The per-batch half of a particle draw's group 1 (core/particle_instance.wgsl
// ParticleBatchUniforms). Binding 0 of the group is the frame's camera MVP with an identity
// model — particle positions arrive in world space — declared by whichever bindings fragment
// the shader already includes (simple_bindings, hgrp_bindings), so it is not repeated here.
// Bindings 1-3 stay free: they are the mesh draw's joint palette and morph data, which no
// particle draw has.
@group(1) @binding(4) var<uniform> particle_batch: ParticleBatchUniforms;
