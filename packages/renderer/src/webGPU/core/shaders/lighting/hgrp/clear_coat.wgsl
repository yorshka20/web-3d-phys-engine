// Clear coat subsystem (_ClearCoat / _CLEARCOAT, hgrp-decompiled-formulas.md §1.14): the coat's
// coverage from _ClearCoatMask.r, its normal between the vertex normal and the mapped one by
// _ClearCoatNormalMode, its F0 = _ClearCoatColor x lerp(0.04, 1, _ClearCoatMetallic) colored by
// the spec ramp read at n.v^2 (white when the ramp is off, as the game leaves F0 uncolored), and
// its roughness from _ClearCoatSmoothness. The ramp is the coat's: a coated material's base
// highlight is the plain F0. Off-stub: hgrp_no_clear_coat, a zero mask and the ramp left to the
// base.
fn hgrp_clear_coat(
    uv: vec2<f32>,
    geom_n: vec3<f32>,
    n: vec3<f32>,
    view_dir: vec3<f32>,
) -> HGRPClearCoat {
    let mask = textureSample(clear_coat_mask, base_sampler, uv).r;
    let normal = normalize(mix(geom_n, n, hgrp_material.clear_coat_normal_mode));
    let nv = clamp(dot(normal, view_dir), 0.0, 1.0);
    let f0 = hgrp_material.clear_coat_color.rgb *
        mix(0.04, 1.0, hgrp_material.clear_coat_metallic) *
        hgrp_spec_ramp_color(nv * nv, 0.5);
    let roughness = 1.0 - hgrp_material.clear_coat_smoothness;
    return HGRPClearCoat(mask, f0, normal, hgrp_ggx_alpha(roughness), roughness, 0.0);
}
