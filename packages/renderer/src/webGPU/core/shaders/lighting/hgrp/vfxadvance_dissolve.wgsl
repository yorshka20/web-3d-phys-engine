// VFXAdvance dissolve (_USE_DISSOLVE, dump variant b310 lines with _686 / _688 / _691;
// material/hgrp/subsystems.ts vfxAdvanceDissolve). Returns (opacity factor, edge weight).
fn hgrp_vfxadvance_dissolve(sets: HGRPVfxAdvanceUvSets, cut_off_distance: f32) -> vec2<f32> {
    let p = hgrp_vfxadvance;
    let uv = hgrp_vfxadvance_uv(sets, p.dissolve_uv_weights, p.dissolve_uv_speed, p.dissolve_uv_rotate, p.dissolve_st, sets.custom1.y);
    let progress = p.dissolve_schedule_offset + cut_off_distance * p.cut_off_affect_dissolve + sets.custom1.z;
    let x = textureSample(dissolve_tex, dissolve_tex_sampler, uv).x - (progress * 2.02 - 1.01);
    return vec2<f32>(
        clamp(x * p.dissolve_edge_sharp, 0.0, 1.0),
        clamp((p.dissolve_emissive_edge - x) * p.dissolve_edge_sharp, 0.0, 1.0),
    );
}
