// VFXDecal's dissolve (_USE_DISSOLVE; material/hgrp/subsystems.ts decalDissolve): x = noise.r −
// lerp(−1, ScheduleOffset·2.02 − 1.01, w), w the weight with _DissolveUseWeight, else 1. The noise
// scrolls by the dissolve custom value, and ScheduleOffset is the custom schedule
// (HGRPVfxDecalCustom: _DissolveCustomData.z and _DissolveScheduleOffset on a mesh). Returns
// (coverage sat(x·Sharp), edge sat((EmissiveEdge − x)·Sharp)).
fn hgrp_vfxdecal_dissolve(uv: HGRPVfxDecalUv, disturb: vec2<f32>, weight: f32) -> vec2<f32> {
    let p = hgrp_vfxdecal;
    let layer = hgrp_vfx_rotate(
        hgrp_vfxdecal_uv(uv, p.dissolve_switch_uv) + p.dissolve_uv_speed.xy * time_data.time +
            p.dissolve_uv_speed.zw * uv.custom.dissolve,
        p.dissolve_uv_rotate,
    ) * p.dissolve_st.xy + p.dissolve_st.zw + disturb * p.dissolve_use_disturb;
    let noise = textureSample(dissolve_tex, dissolve_tex_sampler, hgrp_unity_uv(layer)).x;
    let x = noise - mix(
        -1.0,
        uv.custom.schedule * 2.02 - 1.01,
        select(1.0, weight, p.dissolve_use_weight != 0.0),
    );
    return vec2<f32>(
        clamp(x * p.dissolve_edge_sharp, 0.0, 1.0),
        clamp((p.dissolve_emissive_edge - x) * p.dissolve_edge_sharp, 0.0, 1.0),
    );
}
