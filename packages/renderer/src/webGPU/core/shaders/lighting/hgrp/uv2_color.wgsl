// UV2 color subsystem (_UseUV2Color / _UV2_COLOR, hgrp-decompiled-formulas.md §1.20): a mask on
// the second UV set (_ExtraAlphaMask, read a mip sharper) tints the base toward
// _ExtraRootTintColor where G is low and _ExtraDepthTintColor where B is low — the roots and the
// depth of fur cards and tails — and replaces the base alpha with its A, faded where the surface
// turns edge-on (|V.N| below _ViewFade). Off-stub: the base as sampled.
fn hgrp_uv2_color(
    base: vec4<f32>,
    uv1: vec2<f32>,
    geom_n: vec3<f32>,
    view_dir: vec3<f32>,
) -> vec4<f32> {
    let m = hgrp_material;
    let mask = textureSampleBias(extra_alpha_mask, base_sampler, uv1, -1.0);
    let tint = mix(m.extra_root_tint_color.rgb, vec3<f32>(1.0), mask.g) *
        mix(m.extra_depth_tint_color.rgb, vec3<f32>(1.0), mask.b);
    let facing = clamp(abs(dot(view_dir, geom_n)), 0.0, 1.0);
    let alpha = mask.a * smoothstep(m.view_fade - 0.2, m.view_fade, facing) * m.base_color.a;
    return vec4<f32>(base.rgb * tint, alpha);
}
