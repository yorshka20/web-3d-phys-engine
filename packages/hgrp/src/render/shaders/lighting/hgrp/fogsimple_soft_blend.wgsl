// FogSimple soft blend (_USE_SOFTBLEND; render/material/subsystems.ts softBlend): opacity over
// the view-depth gap to the opaque scene behind the fragment, with no bias (unlike VFXBaseV2's).
fn hgrp_vfxbase_soft_blend(frag_position: vec4<f32>, view_depth: f32) -> f32 {
    let scene = hgrp_vfx_view_depth(textureLoad(scene_depth, vec2<i32>(frag_position.xy), 0));
    return clamp((scene - view_depth) / hgrp_fogsimple.soft_distance, 0.0, 1.0);
}
