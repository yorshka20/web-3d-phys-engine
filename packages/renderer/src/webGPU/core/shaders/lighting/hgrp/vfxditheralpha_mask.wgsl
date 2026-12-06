// VFXDitherAlphaNoLighting's mask (_USE_MASK, dump variants b316 / b319; material/hgrp/
// subsystems.ts ditherMask): an alpha factor, red or alpha of the map, whose UV scrolls with
// custom1.y and takes the disturb offset × _MaskTexUseDisturb.
fn hgrp_vfxditheralpha_mask(uv_a: vec2<f32>, uv_b: vec2<f32>, custom: f32, disturb: vec2<f32>) -> f32 {
    let p = hgrp_vfxditheralpha;
    let mask_uv = hgrp_vfx_layer_uv(uv_a, uv_b, p.mask_uv_weights, p.mask_uv_speed, custom, p.mask_uv_rotate, p.mask_st);
    return hgrp_vfx_as_alpha(
        textureSample(mask_tex, mask_tex_sampler, hgrp_unity_uv(mask_uv + disturb * p.mask_use_disturb)),
        p.mask_as_alpha,
    ).a;
}
