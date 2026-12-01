// Silk stockings subsystem (_SilkStockings / _SILK_STOCKINGS, hgrp-decompiled-formulas.md
// §1.12): the CharacterNPR material's tights model on the dry path — the weather system is off
// (_CharacterParams10 = 0), so the wetness is 0 and the wet color, the wet smoothness and the
// rain mask never enter. Two terms: a view-dependent coverage that pulls the albedo and the
// shadow color together toward _SilkStockingsColor — thin facing the viewer, dense at grazing
// angles — and an anisotropic GGX lobe along the mesh tangent added to the specular. The
// advanced mode reads _SilkStockingsMask: R scales the lobe, G sets its anisotropy. Off-stub:
// the inputs as sampled, no lobe.

// density = lerp(_SilkStockingsMinAffect, _SilkStockingsMaxAffect, sat((1.05 - n.v)^(2 sheer)));
// albedo' = lerp(albedo x _SilkStockingsDryColor, _SilkStockingsColor.rgb, density), and the
// shadow color likewise, so the shade blend keeps its tiers and the edge darkens toward the color
// on both sides of the terminator. n.v reads the normal-mapped normal. The sheerness
// clamp(base alpha + 1 - _SilkStockingsColor.a, 0, 1) is how much skin shows through: the base
// alpha is the authored fabric density (~0.52 on Pelica's tights) and the color's alpha offsets
// it, so an opaque color leaves the density as painted.
fn hgrp_silk_coverage(
    albedo: vec3<f32>,
    shadow_color: vec3<f32>,
    base_alpha: f32,
    ndotv: f32,
) -> HGRPSilkCoverage {
    let color = hgrp_material.silk_color;
    let dry = hgrp_material.silk_dry_color.rgb;
    let sheer = clamp(base_alpha + 1.0 - color.a, 0.0, 1.0);
    let grazing = clamp(pow(1.05 - ndotv, 2.0 * sheer), 0.0, 1.0);
    let density = mix(hgrp_material.silk_min_affect, hgrp_material.silk_max_affect, grazing);
    return HGRPSilkCoverage(
        mix(albedo * dry, color.rgb, density),
        mix(shadow_color * dry, color.rgb, density),
        sheer,
    );
}

// The anisotropic lobe, added to the GGX term under the same specular color (F0 x RS), the
// shadow-side attenuation and light(N). The anisotropy
// a = dir x (1 - sat(sheer x _SilkStockingsSpecularFalloff)), with
// dir = -lerp(_SilkStockingsAnisoDirection, 0.5, sat(base alpha / 2)), or in the advanced mode
// clamp(2 mask.g - 1, -0.95, 0.95) (not negated), stretches the GGX alpha to
// alpha_t = (1 + a) alpha along the tangent and alpha_b = (1 - a) alpha along the bitangent,
// evaluated at H2 = normalize(H' + V x _SilkStockingsSpecularValue) — the "highlight position
// offset", more V pulls the lobe toward the view direction:
// D = (alpha_t alpha_b)^3 / ((alpha_t T.H2)^2 + (alpha_b B.H2)^2 + (alpha_t alpha_b N.H2)^2)^2,
// clamped at 20 and scaled by _SilkStockingsSpecularInt x _SilkStockingsSpecularMinAtMinWetness
// (the dry-state minimum; x mask.r in the advanced mode). T is the mesh tangent orthogonalized
// against the shading normal, B = N x T x handedness.
fn hgrp_silk_spec_term(
    uv: vec2<f32>,
    n: vec3<f32>,
    world_tangent: vec3<f32>,
    handedness: f32,
    view_dir: vec3<f32>,
    half_vector: vec3<f32>,
    ggx_alpha: f32,
    base_alpha: f32,
    sheer: f32,
) -> f32 {
    let m = hgrp_material;
    let mask = textureSample(silk_stockings_mask, base_sampler, uv);
    let advanced = m.silk_advance > 0.5;
    let t = normalize(world_tangent - n * dot(world_tangent, n));
    let b = cross(n, t) * handedness;
    let direction = select(
        -mix(m.silk_aniso_direction, 0.5, clamp(base_alpha * 0.5, 0.0, 1.0)),
        clamp(mask.g * 2.0 - 1.0, -0.95, 0.95),
        advanced,
    );
    let aniso = direction * (1.0 - clamp(sheer * m.silk_spec_falloff, 0.0, 1.0));
    let alpha_t = (1.0 + aniso) * ggx_alpha;
    let alpha_b = (1.0 - aniso) * ggx_alpha;
    let alpha_tb = alpha_t * alpha_b;
    let h2 = normalize(half_vector + view_dir * m.silk_specular_value);
    let v = vec3<f32>(alpha_t * dot(t, h2), alpha_b * dot(b, h2), alpha_tb * dot(n, h2));
    let len2 = dot(v, v);
    let num = alpha_tb * alpha_tb * alpha_tb;
    let den = len2 * len2;
    let d = select(1.0, num / den, num != den);
    let scale = m.silk_specular_int * m.silk_specular_min_at_min_wetness * select(1.0, mask.r, advanced);
    return clamp(d, 0.0, 20.0) * scale;
}
