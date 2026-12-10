// VFXSmoke_SixWay mask (_USE_MASK; render/material/subsystems.ts sixWayMask): on uv0 or uv1
// (_MaskUVSet), scrolled by custom1.y, read as (1, 1, 1, r) under _UseMaskTexAsAlpha.
fn hgrp_vfxsmokesixway_mask(uv0: vec2<f32>, uv1: vec2<f32>, custom: f32) -> vec4<f32> {
    let p = hgrp_vfxsmokesixway;
    let uv = hgrp_vfxsmokesixway_layer_uv(
        select(uv0, uv1, p.mask_uv_set != 0.0), p.mask_uv_speed, custom, p.mask_uv_rotate, p.mask_st,
    );
    return hgrp_vfx_as_alpha(textureSample(mask_tex, mask_tex_sampler, unity_uv(uv)), p.mask_as_alpha);
}
