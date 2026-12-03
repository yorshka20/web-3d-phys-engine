// HGRP/Effect/VFXCharacterOutline — an entity render VFX overlay: the host's mesh drawn as an
// inverted hull (core/hgrp_vfxcharacteroutline_mesh_vertex.wgsl) and filled with one tint,
// transcribed from the ForwardOnly pass of the dump (b16; b17 adds _USE_FOCUS_SCREEN_CENTER).
// The presets blend it One / One, so the stroke adds light around the silhouette.
//
//   alpha  sat(sat(Tint.a × focus) × TintColorAlpha); focus = sat((InnerSize − distance from
//          the screen centre ÷ min(screen)) ÷ OuterRange + 1) under _UseFocusScreenCenter, else 1
//   color  clamp(Tint.rgb × TintColorIntensity ÷ exposure when ignoring it, 0, 1000) × alpha
//
// The height fog the game composites over it is not part of this renderer's frame.

@fragment
fn fs_main(input: HGRPVfxCharacterOutlineVaryings) -> @location(0) vec4<f32> {
    let p = hgrp_vfxcharacteroutline;
    let screen = vec2<f32>(textureDimensions(scene_depth));
    let pixel = floor(input.position.xy);
    let centre = floor(screen * 0.5);
    let focus = clamp(
        (p.focus_inner - distance(pixel, centre) / floor(min(screen.x, screen.y))) / p.focus_outer + 1.0,
        0.0,
        1.0,
    );
    let alpha = clamp(
        clamp(p.tint_color.a * select(1.0, focus, p.use_focus != 0.0), 0.0, 1.0) * p.tint_alpha,
        0.0,
        1.0,
    );
    let rgb = clamp(
        p.tint_color.rgb * p.tint_intensity * hgrp_vfx_exposure_scale(p.ignore_post_exposure),
        vec3<f32>(0.0),
        vec3<f32>(1000.0),
    ) * alpha;
    return hgrp_debug_view(vec4<f32>(rgb, alpha), vec2<f32>(0.0));
}
