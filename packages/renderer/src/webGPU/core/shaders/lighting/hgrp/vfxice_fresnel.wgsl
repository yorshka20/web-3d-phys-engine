// VFXIce rim (_USE_FRESNEL, dump variant b31; material/hgrp/subsystems.ts iceFresnel):
// x = fres = lerp(1 − f, f, flip), f = pow(sat(V·N + bias), power); y = the opacity it carries,
// (1 − affect) + fres × affect.
fn hgrp_vfxice_fresnel(view: vec3<f32>, normal: vec3<f32>) -> vec2<f32> {
    let p = hgrp_vfxice;
    let f = pow(clamp(dot(view, normal) + p.fresnel_bias, 0.0, 1.0), p.fresnel_power);
    let fres = mix(1.0 - f, f, p.fresnel_flip);
    return vec2<f32>(fres, (1.0 - p.fresnel_affect_opacity) + fres * p.fresnel_affect_opacity);
}
