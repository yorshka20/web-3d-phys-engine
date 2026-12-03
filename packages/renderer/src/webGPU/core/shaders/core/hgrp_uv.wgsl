// Engine UVs run v-down (glTF; textures are uploaded top row first), Unity's v-up: texture
// transforms authored in Unity (an _ST offset, a V scroll, a UV rotation, polar UVs, a
// direction read from a texture) only mean the same thing evaluated on the flipped UV. Every
// HGRP UV formula therefore runs in Unity's space: engine UVs are flipped in, the result
// flipped back where a texture is sampled. The flip is its own inverse.
fn hgrp_unity_uv(uv: vec2<f32>) -> vec2<f32> {
    return vec2<f32>(uv.x, 1.0 - uv.y);
}

// An _ST tiling authored in Unity, applied to an engine UV; the result is an engine UV, so
// tilings compose (the per-texture _ST over the vertex stage's _BaseMap_ST).
fn hgrp_unity_st(uv: vec2<f32>, st: vec4<f32>) -> vec2<f32> {
    return hgrp_unity_uv(hgrp_unity_uv(uv) * st.xy + st.zw);
}
