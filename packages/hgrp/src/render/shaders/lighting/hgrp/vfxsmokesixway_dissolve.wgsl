// VFXSmoke_SixWay dissolve (_USE_DISSOLVE; render/material/subsystems.ts sixWayDissolve):
// x = dissolve.r − ((schedule + custom1.z) × 2.02 − 1.01); returns the coverage sat(x × sharp)
// and the edge sat((EmissiveEdge − x) × sharp).
fn hgrp_vfxsmokesixway_dissolve(uv0: vec2<f32>, uv1: vec2<f32>, custom: f32, schedule: f32) -> vec2<f32> {
    let p = hgrp_vfxsmokesixway;
    let uv = hgrp_vfxsmokesixway_layer_uv(
        mix(uv0, uv1, p.dissolve_uv_set), p.dissolve_uv_speed, custom, p.dissolve_uv_rotate, p.dissolve_st,
    );
    let x = textureSample(dissolve_tex, dissolve_tex_sampler, unity_uv(uv)).r -
        ((p.dissolve_schedule_offset + schedule) * 2.02 - 1.01);
    return vec2<f32>(
        clamp(x * p.dissolve_edge_sharp, 0.0, 1.0),
        clamp((p.dissolve_emissive_edge - x) * p.dissolve_edge_sharp, 0.0, 1.0),
    );
}
