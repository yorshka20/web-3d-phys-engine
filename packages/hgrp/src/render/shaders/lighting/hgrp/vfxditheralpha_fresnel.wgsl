// VFXDitherAlpha fresnel (_USE_FRESNEL; render/material/subsystems.ts fresnel): VFXBaseV2's rim
// on VFXDitherAlpha's uniform block. `color` is the tinted color after the second main map
// with the coverage in alpha; the rim repaints it before the dissolve edge, and both passes read
// the shading normal (the normal map's, when there is one) turned toward the viewer.
fn hgrp_vfxbase_fresnel(color: vec4<f32>, view_dir: vec3<f32>, normal: vec3<f32>) -> vec4<f32> {
    let p = hgrp_vfxditheralpha;
    let f = pow(clamp(dot(view_dir, normal) + p.fresnel_bias, 0.0, 1.0), p.fresnel_power);
    let fres = mix(1.0 - f, f, p.fresnel_flip);
    let rgb = mix(color.rgb, p.fresnel_color.rgb, p.fresnel_color.a * fres);
    let alpha = color.a * mix(1.0, fres, p.fresnel_affect_opacity);
    return vec4<f32>(rgb, alpha);
}
