// VFXDecal's disturb (_USE_DISTURB; material/hgrp/subsystems.ts decalDisturb): h = r·(1 + Bi) −
// Bi, the offset (h·UIntensity, h·VIntensity), × the weight with _DisturbUseWeight. The layer
// scrolls before its tiling, unrotated.
fn hgrp_vfxdecal_disturb(uv: HGRPVfxDecalUv, weight: f32) -> vec2<f32> {
    let p = hgrp_vfxdecal;
    let layer = (hgrp_vfxdecal_uv(uv, p.disturb_switch_uv) + p.disturb_uv_speed.xy * time_data.time +
        p.disturb_uv_speed.zw * uv.custom.disturb) * p.disturb_st.xy + p.disturb_st.zw;
    let r = textureSample(disturb_tex1, disturb_tex1_sampler, hgrp_unity_uv(layer)).x;
    let h = r * (p.bi_disturb + 1.0) - p.bi_disturb;
    return vec2<f32>(h * p.disturb_u, h * p.disturb_v) * select(1.0, weight, p.disturb_use_weight != 0.0);
}
