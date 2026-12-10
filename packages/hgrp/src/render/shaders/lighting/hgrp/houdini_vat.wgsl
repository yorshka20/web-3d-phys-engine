// Houdini VAT, soft-body deformation (_VAT_SOFTBODY on VFXBaseV2 and LitEffect;
// render/material/subsystems.ts houdiniVat). _PositionTexture holds one row block per frame: a
// vertex's column and its first frame's row are its UV1, and frame n (1-based, `display_frame`,
// which the effect's clips drive, played in whole frames) is (n - 1) / frame_count of the
// texture further. A texel is the point's offset from its rest position in Unity's object frame:
// as stored when `texture_format` is 1 (a half-float texture), a fraction of the bounds when it
// is 0. A point whose UV1 v (Unity's, bottom-up) is at most 0.1 is not part of the animation and
// collapses onto the object's origin. The bounds' tenths also give the texture's padding: the
// used share of a row is 1 - ceil(10 min.z) + 10 min.z, of the frame stack
// 1 + 10 max.x + floor(-10 max.x). The mesh is mirrored in x from Unity's frame, so the offset is
// too; returned is the move from the vertex's own position, in object space. Normals keep the
// mesh's.
fn hgrp_houdini_vat(
    uv1: vec2<f32>,
    position: vec3<f32>,
    bound_min: vec3<f32>,
    bound_max: vec3<f32>,
    frame_count: f32,
    display_frame: f32,
    texture_format: f32,
) -> vec3<f32> {
    if (1.0 - uv1.y <= 0.1) {
        return -position;
    }
    let count = max(frame_count, 1.0);
    let frame = (floor(display_frame) - 1.0) % count;
    let row_share = 1.0 - ceil(bound_min.z * 10.0) + bound_min.z * 10.0;
    let stack_share = 1.0 + bound_max.x * 10.0 + floor(-bound_max.x * 10.0);
    let uv = vec2<f32>(uv1.x * row_share, stack_share * (uv1.y + frame / count));
    let texel = textureSampleLevel(position_texture, position_texture_sampler, uv, 0.0).xyz;
    let offset = select(mix(bound_min, bound_max, texel), texel, texture_format != 0.0);
    return vec3<f32>(-offset.x, offset.y, offset.z);
}
