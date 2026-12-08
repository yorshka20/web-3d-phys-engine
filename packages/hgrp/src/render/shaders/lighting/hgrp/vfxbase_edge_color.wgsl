// VFXBaseV2 edge colour (_USE_EDGECOLOR, dump variants b1684 / b1689; render/material/subsystems.ts
// edgeColor): a band over the view-depth gap to the opaque scene behind the fragment (the depth
// prepass), after the fresnel rim and before the exposure. Additive mode adds the band in
// _EdgeColor with the tint alpha; multiply mode tints the colour by _EdgeColor and lets the band
// alone carry the opacity.
fn hgrp_vfxbase_edge_color(color: vec4<f32>, frag_position: vec4<f32>, view_depth: f32) -> vec4<f32> {
    let p = hgrp_vfxbase;
    let scene = hgrp_vfx_view_depth(textureLoad(scene_depth, vec2<i32>(frag_position.xy), 0));
    let band = p.edge_color.a *
        clamp(p.edge_distance / max(scene - view_depth, 0.001) - p.edge_distance_offset, 0.0, 1.0);
    let added = color + vec4<f32>(p.edge_color.rgb, p.tint_alpha) * band;
    let tinted = color * vec4<f32>(p.edge_color.rgb, band);
    return added * p.edge_color_mode + tinted * (1.0 - p.edge_color_mode);
}
