// VFXAdvance mask (_USE_MASK, dump variant b287 line 409; material/hgrp/subsystems.ts
// vfxAdvanceMask): _MaskTex on its own UV, scrolled by custom1.y, multiplied into the color.
fn hgrp_vfxadvance_mask(sets: HGRPVfxAdvanceUvSets) -> vec4<f32> {
    let p = hgrp_vfxadvance;
    let uv = hgrp_vfxadvance_uv(sets, p.mask_uv_weights, p.mask_uv_speed, p.mask_uv_rotate, p.mask_st, sets.custom1.y);
    let mask = textureSample(mask_tex, mask_tex_sampler, uv);
    return mix(mask, vec4<f32>(1.0, 1.0, 1.0, mask.x), p.use_mask_as_alpha);
}
