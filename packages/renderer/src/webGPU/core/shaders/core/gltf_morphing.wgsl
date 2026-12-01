// Morph targets (glTF 2.0 §3.7.2.2) against the group-1 morph bindings: `morph_targets` (the
// drawn geometry's deltas, GeometryManager.createMorphBuffer) and `morph_weights` (the draw
// instance's weights). Like `joint_matrices` they are declared by each entry shader — the
// prepass and the shadow pass bind the MVP group at 0, not 1 — so this file holds only the
// math. Morphing comes before skinning: the deltas live in the mesh's bind space.
//
// Every draw binds them; a geometry without targets binds a header with target_count 0, so
// the loop never runs and there is no "is morphed" branch. A zero weight skips its target's
// reads, which keeps a face mesh with many idle targets cheap.

struct GLTFMorphTargets {
    vertex_count: u32,
    target_count: u32,
    // Target-major, two vec4 per vertex: position delta, normal delta (w unused)
    deltas: array<vec4<f32>>,
}

struct GLTFMorphedVertex {
    position: vec3<f32>,
    normal: vec3<f32>,
}

fn gltf_morph(vertex_index: u32, position: vec3<f32>, normal: vec3<f32>) -> GLTFMorphedVertex {
    var morphed = GLTFMorphedVertex(position, normal);
    for (var t = 0u; t < morph_targets.target_count; t = t + 1u) {
        let w = morph_weights[t];
        if w != 0.0 {
            let base = (t * morph_targets.vertex_count + vertex_index) * 2u;
            morphed.position = morphed.position + morph_targets.deltas[base].xyz * w;
            morphed.normal = morphed.normal + morph_targets.deltas[base + 1u].xyz * w;
        }
    }
    return morphed;
}

fn gltf_morph_position(vertex_index: u32, position: vec3<f32>) -> vec3<f32> {
    var morphed = position;
    for (var t = 0u; t < morph_targets.target_count; t = t + 1u) {
        let w = morph_weights[t];
        if w != 0.0 {
            let base = (t * morph_targets.vertex_count + vertex_index) * 2u;
            morphed = morphed + morph_targets.deltas[base].xyz * w;
        }
    }
    return morphed;
}
