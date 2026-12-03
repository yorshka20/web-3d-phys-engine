// VFXAdvance screen UV set (_UseScreenUV, dump variant b310 lines 416-429; material/hgrp/
// subsystems.ts screenUv). The shader reads _LocalPivortSpace but declares no such property, so
// a material never sets it: the set is always the pixel's, never the pivot's.
fn hgrp_vfxbase_screen_uv(frag_position: vec4<f32>, world_position: vec3<f32>) -> vec2<f32> {
    return hgrp_vfx_screen_uv(
        frag_position,
        world_position,
        0.0,
        hgrp_vfxadvance.pos_y_as_screen_v,
        hgrp_vfxadvance.screen_uv_use_depth,
    );
}
