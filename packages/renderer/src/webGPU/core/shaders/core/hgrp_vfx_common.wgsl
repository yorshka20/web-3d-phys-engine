// Helpers shared by the HGRP effect shaders (materials/HGRPVfx.wgsl, materials/HGRPVfxBase.wgsl):
// their layer UVs rotate about the UV centre and take the screen UV set the same way, and their
// soft fade reads the depth prepass the same way. Needs the group-1 `mvp` binding and the
// group-3 `scene_depth`.

fn hgrp_vfx_rotate(uv: vec2<f32>, m: vec4<f32>) -> vec2<f32> {
    // HLSL mul(row vector, float2x2(m.xy, m.zw)) about the UV centre
    let c = uv - vec2<f32>(0.5);
    return vec2<f32>(c.x * m.x + c.y * m.z, c.x * m.y + c.y * m.w) + vec2<f32>(0.5);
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
