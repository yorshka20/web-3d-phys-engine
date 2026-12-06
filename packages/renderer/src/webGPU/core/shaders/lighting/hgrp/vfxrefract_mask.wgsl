// VFXRefract mask (_USE_MASK, dump variant b177; material/hgrp/subsystems.ts refractMask): its
// UV scrolls by custom1.y and, by _MaskTexUseRefract, follows the refraction offset.
fn hgrp_vfxrefract_mask(uv: vec2<f32>, custom: f32, offset: vec2<f32>) -> vec4<f32> {
    let p = hgrp_vfxrefract;
    let mask_uv = hgrp_vfxrefract_layer_uv(uv, p.mask_uv_speed, custom, p.mask_uv_rotate, p.mask_st)
        + offset * p.mask_use_refract;
    return hgrp_vfx_as_alpha(textureSample(mask_tex, mask_tex_sampler, hgrp_unity_uv(mask_uv)), p.mask_as_alpha);
}
