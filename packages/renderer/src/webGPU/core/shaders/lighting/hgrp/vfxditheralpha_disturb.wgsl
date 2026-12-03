// VFXDitherAlpha's disturb map (_USE_DISTURB, dump variants b204 / b586; material/hgrp/
// subsystems.ts ditherDisturb): the main map's UV offset (hgrp_vfx_disturb_offset) ×
// _MainTexUseDisturb.
fn hgrp_vfxditheralpha_disturb(uv_a: vec2<f32>, uv_b: vec2<f32>, custom: f32) -> vec2<f32> {
    let p = hgrp_vfxditheralpha;
    let texel = textureSample(
        disturb_tex1,
        base_sampler,
        hgrp_unity_uv(hgrp_vfx_layer_uv(uv_a, uv_b, p.disturb_uv_weights, p.disturb_uv_speed, custom, p.disturb_uv_rotate, p.disturb_st)),
    );
    return hgrp_vfx_disturb_offset(texel, p.bi_disturb, p.disturb_normal, p.disturb_u, p.disturb_v) *
        p.main_use_disturb;
}
