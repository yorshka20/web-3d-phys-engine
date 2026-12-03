// VFXDitherAlpha's disturb map (_USE_DISTURB, dump variants b204 / b586; material/hgrp/
// subsystems.ts ditherDisturb): the main map's UV offset. h = r·(1 + Bi) − Bi; with
// _DisturbTex1Normal the offset is ((a·h, g)·2 − 1)·UIntensity — the game's own formula, the
// U intensity on both axes — else (h·UIntensity, h·VIntensity); × _MainTexUseDisturb.
fn hgrp_vfxditheralpha_disturb(uv_a: vec2<f32>, uv_b: vec2<f32>, custom: f32) -> vec2<f32> {
    let p = hgrp_vfxditheralpha;
    let texel = textureSample(
        disturb_tex1,
        base_sampler,
        hgrp_vfxditheralpha_layer_uv(uv_a, uv_b, p.disturb_uv_weights, p.disturb_uv_speed, custom, p.disturb_uv_rotate, p.disturb_st),
    );
    let h = texel.x * (p.bi_disturb + 1.0) - p.bi_disturb;
    let as_normal = (vec2<f32>(texel.w * h, texel.y) * 2.0 - vec2<f32>(1.0)) * p.disturb_u;
    let offset = select(vec2<f32>(h * p.disturb_u, h * p.disturb_v), as_normal, p.disturb_normal != 0.0);
    return offset * p.main_use_disturb;
}
