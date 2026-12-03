// HGRP/Effect/VFXCharacterGrowing — an entity render VFX overlay that draws the host's surface
// below a moving cut-off plane, visible in a band at the plane: the weapon "growing" out of the
// cut as the controller sweeps _CutOffPosY along _CutOffDirection over the renderer bounds.
// Transcribed from the ForwardOnly pass of the dump (b2); vertex stage in
// core/hgrp_vfxcharactergrowing_mesh_vertex.wgsl.
//
//   cut    d = world position · _CutOffDirection; discarded where d > _CutOffPosY
//   color  c = Tint.rgb × TintColorIntensity ÷ exposure when ignoring it × max(0.1, N·L);
//          clamp(c + max(c − ExpThreshold, 0) × ExpIntensity, 0, 1000)
//   alpha  sat(Tint.a × TintColorAlpha × band(d)), straight alpha (the presets blend
//          SrcAlpha / OneMinusSrcAlpha)
//
// The height fog the game composites over it is not part of this renderer's frame.

@fragment
fn fs_main(input: HGRPVfxCharacterGrowingVaryings) -> @location(0) vec4<f32> {
    let p = hgrp_vfxcharactergrowing;
    let d = dot(input.world_position, p.cut_off_direction.xyz);
    if (d > p.cut_off_pos) {
        discard;
    }
    let lambert = max(0.1, dot(normalize(input.world_normal), normalize(scene_lighting.light_dir.xyz)));
    let c = p.tint_color.rgb * p.tint_intensity * hgrp_vfx_exposure_scale(p.ignore_post_exposure) * lambert;
    let rgb = clamp(
        c + max(c - vec3<f32>(p.exp_threshold), vec3<f32>(0.0)) * p.exp_intensity,
        vec3<f32>(0.0),
        vec3<f32>(1000.0),
    );
    let alpha = clamp(p.tint_color.a * p.tint_alpha * hgrp_vfxgrowing_band(d), 0.0, 1.0);
    return hgrp_debug_view(vec4<f32>(rgb, alpha), vec2<f32>(0.0));
}
