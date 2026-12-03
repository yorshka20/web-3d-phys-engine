// Helpers shared by the HGRP effect shaders (materials/HGRPVfx*.wgsl): their layer UVs rotate
// about the UV centre and take the screen UV set the same way, and their soft fade reads the
// depth prepass the same way. Needs the group-1 `mvp` binding and the group-3 `scene_depth`
// and `scene_lighting`.

fn hgrp_vfx_rotate(uv: vec2<f32>, m: vec4<f32>) -> vec2<f32> {
    // HLSL mul(row vector, float2x2(m.xy, m.zw)) about the UV centre
    let c = uv - vec2<f32>(0.5);
    return vec2<f32>(c.x * m.x + c.y * m.z, c.x * m.y + c.y * m.w) + vec2<f32>(0.5);
}

// A layer's UV as VFXDitherAlpha and VFXWater build it: two UV sets weighted (x, y), scrolled by
// time (speed.xy) and by a custom-data channel (speed.zw), rotated about the centre, tiled.
fn hgrp_vfx_layer_uv(
    uv_a: vec2<f32>,
    uv_b: vec2<f32>,
    weights: vec4<f32>,
    speed: vec4<f32>,
    custom: f32,
    rotate: vec4<f32>,
    st: vec4<f32>,
) -> vec2<f32> {
    let uv = uv_a * weights.x + uv_b * weights.y + speed.xy * time_data.time + speed.zw * custom;
    return hgrp_vfx_rotate(uv, rotate) * st.xy + st.zw;
}

// A disturb texel's UV offset (_DisturbTex1): h = r·(1 + Bi) − Bi; with _DisturbTex1Normal
// ((a·h, g)·2 − 1)·UIntensity — the game's own formula, the U intensity on both axes — else
// (h·UIntensity, h·VIntensity).
fn hgrp_vfx_disturb_offset(texel: vec4<f32>, bi: f32, as_normal: f32, u: f32, v: f32) -> vec2<f32> {
    let h = texel.x * (bi + 1.0) - bi;
    let from_normal = (vec2<f32>(texel.w * h, texel.y) * 2.0 - vec2<f32>(1.0)) * u;
    return select(vec2<f32>(h * u, h * v), from_normal, as_normal != 0.0);
}

// View-space depth (metres in front of the camera) of a stored depth value, for the standard
// 0..1 perspective projection the renderer uses: clip.z = a·z + b, clip.w = −z.
fn hgrp_vfx_view_depth(depth: f32) -> f32 {
    let a = mvp.projection_matrix[2][2];
    let b = mvp.projection_matrix[3][2];
    return b / (depth + a);
}

// The screen-space UV set: the pixel (its integer corner) as −1..1 with the aspect folded into
// v, or the view-space offset to the object's origin (local_pivot_space), optionally the world
// y as v, scaled by the origin's view depth past the near plane so the pattern keeps its size
// as the camera moves (use_depth).
fn hgrp_vfx_screen_uv(
    frag_position: vec4<f32>,
    world_position: vec3<f32>,
    local_pivot_space: f32,
    pos_y_as_screen_v: f32,
    use_depth: f32,
) -> vec2<f32> {
    let screen_size = vec2<f32>(textureDimensions(scene_depth));
    let ndc = floor(frag_position.xy) / screen_size * 2.0 - vec2<f32>(1.0);
    let origin = mvp.model_matrix * vec4<f32>(0.0, 0.0, 0.0, 1.0);
    let view_offset = (mvp.view_matrix * vec4<f32>(world_position - origin.xyz, 0.0)).xy;
    var uv = mix(vec2<f32>(ndc.x, ndc.y * screen_size.y / screen_size.x), view_offset, local_pivot_space);
    uv.y = mix(uv.y, world_position.y, pos_y_as_screen_v);
    let near = mvp.projection_matrix[3][2] / mvp.projection_matrix[2][2];
    let origin_depth = -(mvp.view_matrix * origin).z;
    return uv * mix(1.0, max(1.0, origin_depth - near), use_depth);
}

// Engine UVs run v-down (glTF; textures are uploaded top row first), Unity's v-up: texture
// transforms authored in Unity (an _ST offset, a V scroll, a UV rotation, polar UVs) only mean
// the same thing evaluated on the flipped UV. The flip is its own inverse.
fn hgrp_vfx_unity_uv(uv: vec2<f32>) -> vec2<f32> {
    return vec2<f32>(uv.x, 1.0 - uv.y);
}

// A layer texel as the effect shaders read it: as is, or its red channel as the alpha of white
// (the "Use … As Alpha" toggles).
fn hgrp_vfx_as_alpha(texel: vec4<f32>, as_alpha: f32) -> vec4<f32> {
    return mix(texel, vec4<f32>(1.0, 1.0, 1.0, texel.x), as_alpha);
}

// The near-camera fade (_UseNearCameraFade): fade in over Start..End of view depth and out over
// Start2..End2 (Start2 > End2), as written — fade = (start, end, start2, end2).
fn hgrp_vfx_near_fade(view_depth: f32, fade: vec4<f32>, use_fade: f32) -> f32 {
    return select(
        1.0,
        clamp((view_depth - fade.x) / (fade.y - fade.x), 0.0, 1.0)
            * clamp((view_depth - fade.z) / (fade.w - fade.z), 0.0, 1.0),
        use_fade != 0.0,
    );
}

// The factor that leaves a color as authored through the post pass's exposure
// (_IgnorePostExposure): the color is written pre-divided by it.
fn hgrp_vfx_exposure_scale(ignore_post_exposure: f32) -> f32 {
    return mix(1.0, 1.0 / max(scene_lighting.env_params.z, 1e-3), ignore_post_exposure);
}
