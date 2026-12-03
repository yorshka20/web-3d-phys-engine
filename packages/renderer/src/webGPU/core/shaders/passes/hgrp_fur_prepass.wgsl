// The opaque fur's strand cut, drawn by HGRPFurPrepassStage at the head of the forward pass —
// the game's depth prepass (PreGBuffer b1901) for this material: the strand coverage against
// interleaved-gradient noise per pixel, depth written for the survivors, no color. The fur's
// main draw then tests _ZTest Equal (b766) and shades only the outermost surviving shell of
// each pixel; the shells sit within a few depth ulps of one another, so without this split
// every shell over a pixel would run the whole shading. The vertex stage is the material's
// (core/hgrp_npr_vertex_main.wgsl, invariant position), so both draws land on the same depth.
// The pattern shifts by the TAA frame index (_TaaFrameInfo.z) so the history averages the
// dither into soft, partly covered strand tips; without TAA the offset is 0 and it holds still,
// since a moving pattern would only flicker.

@fragment
fn fs_main(
    raw: GLTFVertexOutput,
    @builtin(front_facing) front_facing: bool,
) -> @location(0) vec4<f32> {
    let input = hgrp_face_frame(raw, front_facing);
    // The main draw dissolves this pixel away too, so it must not keep depth
    _ = hgrp_character_dissolve(
        input.uv0,
        input.uv1,
        input.world_position,
        mvp.view_matrix,
        hgrp_object_origin(),
    );
    let n_geo = normalize(input.world_normal);
    let view_dir = normalize(mvp.camera_pos - input.world_position);
    // The main draw's alpha clip reads the same base; a pixel it would clip must not keep depth
    hgrp_alpha_clip(hgrp_uv2_color(hgrp_base_sample(input.uv0), input.uv1, n_geo, view_dir));

    let coverage = hgrp_fur_strands(input.uv0, input.uv1.x, n_geo, view_dir).x;
    let cell = floor(input.position.xy + vec2<f32>(scene_lighting.frame_params.x));
    let ign = fract(52.982918 * fract(dot(cell, vec2<f32>(0.06711056, 0.00583715))));
    if coverage - ign < 0.0 {
        discard;
    }
    return vec4<f32>(0.0);
}
