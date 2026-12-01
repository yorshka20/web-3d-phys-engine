// Anisotropy subsystem (_UseAnisotropy / _ANISOTROPY_SPECULAR_ON, hgrp-decompiled-formulas.md
// §1.15): the tangent frame — the mesh tangent, or the horizontal direction cross(N_vertex, up)
// when _AnisotropyUseGeometryTangent is off, made orthogonal to the shading normal — and the
// material's stretch, second lobe and dielectric F0 scale, each weighted by the surface map's G.
// Off-stub: hgrp_no_anisotropy, a zero stretch and G as the plain specular amount.
fn hgrp_anisotropy(
    n: vec3<f32>,
    geom_n: vec3<f32>,
    tangent: vec3<f32>,
    handedness: f32,
    g: f32,
) -> HGRPAnisotropy {
    let horizontal = cross(geom_n, vec3<f32>(0.0, 1.0, 0.0));
    let axis = select(
        horizontal * inverseSqrt(max(6.1035e-5, dot(horizontal, horizontal))),
        tangent,
        hgrp_material.anisotropy_use_geometry_tangent > 0.5,
    );
    let t = normalize(axis - n * dot(axis, n));
    return HGRPAnisotropy(
        t,
        cross(n, t) * handedness,
        hgrp_material.anisotropy_direction_main * g,
        hgrp_material.anisotropy_direction_additional * g,
        hgrp_material.anisotropy_offset_additional,
        hgrp_material.anisotropy_color_additional.rgb * g,
        mix(1.0, hgrp_material.anisotropy_intensity_multiplier, g),
        0.0,
    );
}
