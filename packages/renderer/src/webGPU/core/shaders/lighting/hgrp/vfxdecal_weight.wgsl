// VFXDecal's weight ramp (_USE_WEIGHT; material/hgrp/subsystems.ts decalWeight): (1 − I) + r·I,
// I = _WeightTexIntensity. Untiled by time; scales the disturb and the dissolve threshold.
fn hgrp_vfxdecal_weight(uv: HGRPVfxDecalUv) -> f32 {
    let p = hgrp_vfxdecal;
    let layer = hgrp_vfxdecal_uv(uv, p.weight_switch_uv) * p.weight_st.xy + p.weight_st.zw;
    let r = textureSample(weight_tex, weight_tex_sampler, hgrp_unity_uv(layer)).x;
    return (1.0 - p.weight_intensity) + r * p.weight_intensity;
}
