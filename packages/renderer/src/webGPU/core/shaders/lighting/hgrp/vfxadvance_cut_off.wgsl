// VFXAdvance directional cut-off (_USE_CUT_OFF, dump variants b283 lines 112-114 and b310;
// material/hgrp/subsystems.ts vfxAdvanceCutOff). Returns (opacity factor, signed distance
// below the clip); the dissolve reads the distance through _CutOffAffectDissolve.
fn hgrp_vfxadvance_cut_off(world_position: vec3<f32>, object_position: vec3<f32>) -> vec2<f32> {
    let p = hgrp_vfxadvance;
    let position = world_position * p.cut_off_space + object_position * (1.0 - p.cut_off_space);
    let d = p.cut_off_pos_y - dot(position, p.cut_off_direction.xyz);
    let kept = step(0.0, d) * clamp(1.0 - max(0.0, d - p.cut_off_width) / p.cut_off_transition, 0.0, 1.0);
    return vec2<f32>((1.0 - p.cut_off_affect_opacity) + kept * p.cut_off_affect_opacity, d);
}
