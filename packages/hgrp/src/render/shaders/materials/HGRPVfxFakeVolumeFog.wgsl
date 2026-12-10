// HGRP/Effect/VFXFakeVolumeFog — fog filling a box (the object's unit cube), drawn on its back
// faces (Cull Front, premultiplied: render/material/descriptor.ts HGRP_FIXED_PASS_STATE). The
// `vfxfakevolumefog` ForwardOnly pass without _USE_NOISE3D / _USE_FOG; its float toggles are
// uniform fields (HGRPVfxFakeVolumeFogParams).
//
//   ray       from the nearer of the back face and the opaque scene toward the camera; its
//             length inside the box, in metres (capped at the camera when inside)
//   alpha     FogColor.a × (1 − 2^(−length × FogExponent)) × FogDensity × sat(1 − |p × dir| /
//             CubEdgeFade) × (1 − sat((p.y − HeightOffset) × HeightFalloff)), × (1 − smoothstep(
//             VerticalFalloffMin − ½, Max − ½, p.y)) when Max > Min, × TintColorAlpha; p the
//             point in the box frame. Without _canWalkIn × sat(camera's distance to the box /
//             NearFadeDistance) × sat(length / NearFadeDistance)
//   fades     × (1 − sat(distance / FogIntensityFadeDistance)) × smoothstep(min(FogDepthEnd,
//             0.99), 1, sat(distance / FogDepthStart)), distance the point's or (_UseCenter) the
//             origin's; _nearDisplay × (1 − sat(origin distance / NearDisplayDistance))
//   color     FogColor.rgb, ÷ exposure when ignoring it
//
// The box frame assumes the model matrix carries no shear (its axes orthogonal), as the authored
// shader's inverse rows do. The engine's effect color grade (_VFXParams1) reads as neutral.

struct HGRPVfxFakeVolumeFogVaryings {
    @builtin(position) position: vec4<f32>,
    @location(0) world_position: vec3<f32>,
}

@fragment
fn fs_main(input: HGRPVfxFakeVolumeFogVaryings) -> @location(0) vec4<f32> {
    let p = hgrp_vfxfakevolumefog;
    let metre = hgrp_vfx_units_per_metre();
    let camera = mvp.camera_pos;

    let face_depth = hgrp_vfx_view_metres(input.world_position);
    let scene = hgrp_vfx_view_depth(textureLoad(scene_depth, vec2<i32>(input.position.xy), 0));
    let point = camera + (input.world_position - camera) * (min(scene, face_depth) / face_depth);

    let origin = mvp.model_matrix[3].xyz;
    let ax = mvp.model_matrix[0].xyz;
    let ay = mvp.model_matrix[1].xyz;
    let az = mvp.model_matrix[2].xyz;
    let rx = ax / dot(ax, ax);
    let ry = ay / dot(ay, ay);
    let rz = az / dot(az, az);
    let local = vec3<f32>(dot(rx, point - origin), dot(ry, point - origin), dot(rz, point - origin));
    let to_camera = camera - point;
    let toward = vec3<f32>(dot(rx, to_camera), dot(ry, to_camera), dot(rz, to_camera));
    let span = length(toward);
    let dir = toward / span;
    let exits = max((vec3<f32>(-0.5) - local) / dir, (vec3<f32>(0.5) - local) / dir);
    let inside = min(min(min(exits.x, exits.y), exits.z), span) *
        length(ax * dir.x + ay * dir.y + az * dir.z) / metre;

    var alpha = p.fog_color.a * (1.0 - exp2(-inside * p.fog_exponent)) * p.fog_density *
        clamp(1.0 - length(cross(local, dir)) / p.cube_edge_fade, 0.0, 1.0) *
        (1.0 - clamp((local.y - p.height_offset) * p.height_falloff, 0.0, 1.0));
    if (p.vertical_falloff_max > p.vertical_falloff_min) {
        alpha *= 1.0 - smoothstep(p.vertical_falloff_min - 0.5, p.vertical_falloff_max - 0.5, local.y);
    }
    alpha *= p.tint_alpha;

    let camera_local = vec3<f32>(dot(rx, camera - origin), dot(ry, camera - origin), dot(rz, camera - origin));
    let outside = camera_local - clamp(camera_local, vec3<f32>(-0.5), vec3<f32>(0.5));
    let camera_gap = length(ax * outside.x + ay * outside.y + az * outside.z) / metre;
    let walk_out = clamp(camera_gap / p.near_fade_distance, 0.0, 1.0) *
        clamp(inside / p.near_fade_distance, 0.0, 1.0);
    alpha *= mix(walk_out, 1.0, p.can_walk_in);

    let point_distance = distance(point, camera) / metre;
    let origin_distance = distance(origin, camera) / metre;
    var coverage = clamp(alpha, 0.0, 1.0) *
        (1.0 - clamp(mix(point_distance, origin_distance, p.intensity_fade_use_center) /
            p.intensity_fade_distance, 0.0, 1.0)) *
        smoothstep(min(p.depth_end, 0.99), 1.0, clamp(point_distance / p.depth_start, 0.0, 1.0));
    if (p.near_display > 0.5) {
        coverage *= 1.0 - clamp(origin_distance / p.near_display_distance, 0.0, 1.0);
    }
    let rgb = p.fog_color.rgb * post_exposure_scale(p.ignore_post_exposure);
    return hgrp_debug_view(vec4<f32>(rgb * coverage, coverage), vec2<f32>(0.0));
}
