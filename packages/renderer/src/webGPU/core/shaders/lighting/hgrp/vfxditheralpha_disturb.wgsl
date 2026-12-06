// The disturb map of VFXDitherAlpha and VFXDitherAlphaNoLighting (_USE_DISTURB, dump variants
// b204 / b586, NoLighting b113 / b298; material/hgrp/subsystems.ts ditherDisturb): the UV offset
// (hgrp_vfx_disturb_offset) each layer scales by its own _<layer>UseDisturb.
fn hgrp_vfxditheralpha_disturb(uv_a: vec2<f32>, uv_b: vec2<f32>, custom: f32) -> vec2<f32> {
    let p = hgrp_vfxditheralpha;
    let texel = textureSample(
        disturb_tex1,
        disturb_tex1_sampler,
        hgrp_unity_uv(hgrp_vfx_layer_uv(uv_a, uv_b, p.disturb_uv_weights, p.disturb_uv_speed, custom, p.disturb_uv_rotate, p.disturb_st)),
    );
    return hgrp_vfx_disturb_offset(texel, p.bi_disturb, p.disturb_normal, p.disturb_u, p.disturb_v);
}
