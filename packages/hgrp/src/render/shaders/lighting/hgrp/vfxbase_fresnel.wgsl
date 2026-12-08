// VFXBaseV2 fresnel (_USE_FRESNEL, dump variant b1440; render/material/subsystems.ts fresnel).
// The normal is the vertex normal as interpolated, not renormalized and not flipped for the
// back face — a two-sided sheet seen from behind takes the rim of its far side, as in the game.
// The opacity is clamped to [0, 1] before the rim scales it.
fn hgrp_vfxbase_fresnel(color: vec4<f32>, view_dir: vec3<f32>, normal: vec3<f32>) -> vec4<f32> {
    let p = hgrp_vfxbase;
    let f = pow(clamp(dot(view_dir, normal) + p.fresnel_bias, 0.0, 1.0), p.fresnel_power);
    let fres = mix(1.0 - f, f, p.fresnel_flip);
    let rgb = mix(color.rgb, p.fresnel_color.rgb, p.fresnel_color.a * fres);
    let alpha = clamp(color.a, 0.0, 1.0) * mix(1.0, fres, p.fresnel_affect_opacity);
    return vec4<f32>(rgb, alpha);
}
