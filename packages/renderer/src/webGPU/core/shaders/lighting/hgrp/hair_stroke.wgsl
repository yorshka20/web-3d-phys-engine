// Hair stroke subsystem (_StrokeOn / _STROKE_ON, hgrp-decompiled-formulas.md §3.1): a
// per-strand shift map whose R, remapped to [-1, 1] and scaled by _StrokeScale, offsets both
// Kajiya-Kay highlights along the strand, so the bands break up strand by strand. Read at UV0
// through its own tiling. Off-stub: no shift.
fn hgrp_hair_stroke(uv0: vec2<f32>) -> f32 {
    let st = hgrp_material.stroke_map_st;
    let shift = textureSample(stroke_map, base_sampler, hgrp_unity_st(uv0, st)).r;
    return (shift * 2.0 - 1.0) * hgrp_material.stroke_scale;
}
