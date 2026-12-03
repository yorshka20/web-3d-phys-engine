// VFXRefract two-read split (_USE_RGBOFFSET, dump variant b207; material/hgrp/subsystems.ts
// refractRgbOffset): the main read's channels against reads at d and d × _GOffset, each through
// its color mask.
fn hgrp_vfxrefract_split(uv: vec2<f32>, base: vec3<f32>, offset: vec2<f32>) -> vec3<f32> {
    let p = hgrp_vfxrefract;
    return max(
        max(base * p.rb_main_mask.rgb, hgrp_vfxrefract_scene(uv + offset) * p.rb_offset1_mask.rgb),
        hgrp_vfxrefract_scene(uv + offset * p.g_offset) * p.rb_offset2_mask.rgb,
    );
}
