// VFXRefract dissolve (_USE_DISSOLVE, dump variant b191; material/hgrp/subsystems.ts
// refractDissolve): the coverage sat((tex.r − ((schedule + custom1.z)·2.02 − 1.01)) × sharp).
// The UV scrolls by time only — the speed's zw is declared but never read.
fn hgrp_vfxrefract_dissolve(uv: vec2<f32>, custom: f32) -> f32 {
    let p = hgrp_vfxrefract;
    let dissolve_uv = hgrp_vfxrefract_layer_uv(
        uv,
        vec4<f32>(p.dissolve_uv_speed.xy, 0.0, 0.0),
        0.0,
        p.dissolve_uv_rotate,
        p.dissolve_st,
    );
    let threshold = (p.dissolve_schedule_offset + custom) * 2.02 - 1.01;
    return clamp(
        (textureSample(dissolve_tex, dissolve_tex_sampler, hgrp_unity_uv(dissolve_uv)).x - threshold) * p.dissolve_edge_sharp,
        0.0,
        1.0,
    );
}
