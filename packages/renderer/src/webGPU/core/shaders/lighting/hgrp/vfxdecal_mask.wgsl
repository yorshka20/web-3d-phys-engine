// VFXDecal's mask (_USE_MASK; material/hgrp/subsystems.ts decalMask), multiplied into the base
// color; its red channel as the alpha of white with _UseMaskTexAsAlpha.
fn hgrp_vfxdecal_mask(uv: HGRPVfxDecalUv, disturb: vec2<f32>) -> vec4<f32> {
    let p = hgrp_vfxdecal;
    let layer = hgrp_vfx_rotate(
        hgrp_vfxdecal_uv(uv, p.mask_switch_uv) + p.mask_uv_speed.xy * time_data.time +
            p.mask_uv_speed.zw * uv.custom.mask,
        p.mask_uv_rotate,
    ) * p.mask_st.xy + p.mask_st.zw + disturb * p.mask_use_disturb;
    return hgrp_vfx_as_alpha(textureSample(mask_tex, mask_tex_sampler, hgrp_unity_uv(layer)), p.mask_as_alpha);
}
