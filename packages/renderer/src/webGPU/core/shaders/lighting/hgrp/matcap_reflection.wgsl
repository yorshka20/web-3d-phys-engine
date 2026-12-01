// Matcap reflection subsystem (_UseMatcap / _MATCAP_ENV_REFLECTION_ON on the standard shader,
// hgrp-decompiled-formulas.md §1.19): the environment the IBL reflects is the matcap read by the
// view-space normal, tinted by _MatcapColor, in place of the cubemap — the rest of the split-sum
// term is unchanged, and the matcap has no roughness levels. Off-stub: the baked character
// cubemap along the reflected view ray at the roughness's mip.
fn hgrp_env_radiance(n: vec3<f32>, view_dir: vec3<f32>, roughness: f32) -> vec3<f32> {
    let n_view = normalize((mvp.view_matrix * vec4<f32>(n, 0.0)).xyz);
    // Unity's v grows upward; the texture is uploaded in file row order
    let uv = vec2<f32>(n_view.x, -n_view.y) * 0.5 + 0.5;
    return textureSample(matcap_tex, ramp_sampler, uv).rgb * hgrp_material.matcap_color.rgb;
}
