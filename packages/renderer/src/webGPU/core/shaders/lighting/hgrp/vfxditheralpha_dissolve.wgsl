// The dissolve of VFXDitherAlpha and VFXDitherAlphaNoLighting (_USE_DISSOLVE;
// material/hgrp/subsystems.ts ditherDissolve): a noise threshold, advanced by
// _DissolveScheduleOffset + custom1.z, that eats the coverage and lights its edge. The noise UV
// scrolls with custom1.y and takes the disturb offset × _DissolveTexUseDisturb. Returns
// (coverage factor, edge weight).
fn hgrp_vfxditheralpha_dissolve(sets: HGRPVfxUvSets, custom1: vec4<f32>, disturb: vec2<f32>) -> vec2<f32> {
    let p = hgrp_vfxditheralpha;
    let uv = hgrp_vfx_layer_uv(sets, p.dissolve_uv_weights, p.dissolve_uv_speed, custom1.y, p.dissolve_uv_rotate, p.dissolve_st);
    let noise = textureSample(dissolve_tex, dissolve_tex_sampler, hgrp_unity_uv(uv + disturb * p.dissolve_use_disturb)).x;
    let x = noise - ((p.dissolve_schedule_offset + custom1.z) * 2.02 - 1.01);
    return vec2<f32>(
        clamp(x * p.dissolve_edge_sharp, 0.0, 1.0),
        clamp((p.dissolve_emissive_edge - x) * p.dissolve_edge_sharp, 0.0, 1.0),
    );
}
