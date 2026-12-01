// HGRP/CharacterNPR_Eye (brow): ramp shadow blend; the brow uses the skin LUT
// (_UseShadowLutTex). The iris renders through the eye overlay stage instead
// (passes/hgrp_eye_overlay.wgsl — same shading, depth-biased projection). Group-2 bindings
// and the subsystem hooks come from the permutation's generated fragments (material/hgrp).

@fragment
fn fs_main(input: GLTFVertexOutput) -> @location(0) vec4<f32> {
    let shaded = hgrp_shade_eye(
        input.uv0,
        input.world_normal,
        input.world_tangent,
        input.world_bitangent,
        input.world_position,
        input.position.xy,
    );
    return hgrp_debug_view(shaded, input.uv0);
}
