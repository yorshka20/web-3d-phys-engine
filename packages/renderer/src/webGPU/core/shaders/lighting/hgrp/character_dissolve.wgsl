// VFX_CHARACTER_DISSOLVE: the dissolve an entity effect drives on a character's own materials
// (characternpr b882 lines 876-878 and 972; skin b184 962 / 1037; hair b258 980 / 1062; eye b39
// 643 / 697; outline b1682 586 / 642; ShadowCaster b2425 269). A cut along _CutOffDirection at
// _CutOffPosY plus a noise threshold that _DissolveScheduleOffset sweeps from 0 (all kept) to 1
// (all gone); where the sum falls under 0.01 / _DissolveEdgeSharp the pixel is discarded, and
// the band just inside the edge emits _DissolveEmissiveColor. Returns that edge emission, which
// the shading adds to its lit sum before the light rig, as the game does.
//
// The game's threshold is max(_DissolveScheduleOffset, unity_Float4x5_Param2.w), a per-renderer
// value no export carries; 0 here. The edge emission's (1 - _AlphaPremultiply) + alpha x
// _AlphaPremultiply weight is 1, as everywhere else in this renderer (guess ledger M7).
fn hgrp_character_dissolve(
    uv0: vec2<f32>,
    uv1: vec2<f32>,
    world_position: vec3<f32>,
    view_matrix: mat4x4<f32>,
    object_origin: vec3<f32>,
) -> vec3<f32> {
    // Unity's UV space, which the view-space offset (y up) already is
    let mesh_uv = hgrp_unity_uv(select(uv0, uv1, hgrp_material.dissolve_uv_set != 0.0));
    // The view-space offset from the object origin: the 3x3 part of the view matrix
    let view_uv = (view_matrix * vec4<f32>(world_position - object_origin, 0.0)).xy;
    let st = hgrp_material.dissolve_tex_st;
    let uv = mix(mesh_uv, view_uv, hgrp_material.dissolve_use_view_uv) * st.xy + st.zw;
    let noise = textureSample(dissolve_tex, base_sampler, hgrp_unity_uv(uv)).r;
    let schedule = max(hgrp_material.dissolve_schedule_offset, 0.0) * 2.02 - 1.01;
    let v = hgrp_material.use_cut_off *
        (hgrp_material.cut_off_pos_y - dot(world_position, hgrp_material.cut_off_direction.xyz)) +
        (noise - schedule) * hgrp_material.use_dissolve;
    let sharp = hgrp_material.dissolve_edge_sharp;
    if clamp(v * sharp, 0.0, 1.0) - 0.01 < 0.0 {
        discard;
    }
    return hgrp_material.dissolve_emissive_color.rgb *
        clamp((hgrp_material.dissolve_emissive_edge - v) * sharp, 0.0, 1.0);
}
