// Leaf's packed map (_NORMAL_MAP, dump variant b667; material/hgrp/subsystems.ts
// leafNormalMap): the tangent normal in rg, the roughness in b and the inverse transmission
// mask in a, sampled on the base map's UV.
fn hgrp_leaf_normal_map(uv: vec2<f32>) -> vec4<f32> {
    return textureSample(normal_map, normal_map_sampler, uv);
}
