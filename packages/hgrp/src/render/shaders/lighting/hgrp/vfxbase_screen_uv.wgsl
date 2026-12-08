// VFXBaseV2 screen UV set (_UseScreenUV, dump variant b1451; render/material/subsystems.ts
// screenUv), shared with the character effect (core/hgrp_vfx_common.wgsl).
fn hgrp_vfxbase_screen_uv(frag_position: vec4<f32>, world_position: vec3<f32>) -> vec2<f32> {
    return hgrp_vfx_screen_uv(
        frag_position,
        world_position,
        hgrp_vfxbase.local_pivot_space,
        hgrp_vfxbase.pos_y_as_screen_v,
        hgrp_vfxbase.screen_uv_use_depth,
    );
}
