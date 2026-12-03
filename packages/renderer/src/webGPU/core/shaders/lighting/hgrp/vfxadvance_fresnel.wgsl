// VFXAdvance fresnel (_USE_FRESNEL, dump variant b285 lines 426-432; material/hgrp/subsystems.ts
// fresnel): VFXBaseV2's rim on VFXAdvance's uniform block. The caller passes the normal facing
// the viewer — the game flips it on a back face here, unlike VFXBaseV2.
fn hgrp_vfxbase_fresnel(color: vec4<f32>, view_dir: vec3<f32>, normal: vec3<f32>) -> vec4<f32> {
    let p = hgrp_vfxadvance;
    let f = pow(clamp(dot(view_dir, normal) + p.fresnel_bias, 0.0, 1.0), p.fresnel_power);
    let fres = mix(1.0 - f, f, p.fresnel_flip);
    let rgb = mix(color.rgb, p.fresnel_color.rgb, p.fresnel_color.a * fres);
    let alpha = clamp(color.a, 0.0, 1.0) * mix(1.0, fres, p.fresnel_affect_opacity);
    return vec4<f32>(rgb, alpha);
}
