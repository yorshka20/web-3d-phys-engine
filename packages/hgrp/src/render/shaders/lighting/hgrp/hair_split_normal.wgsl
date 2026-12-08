// Hair split normal subsystem (_UseSpecBumpMap, the hair shader's _SPECULAR_NORMALMAP): both
// hair normals come from _SplitNormalMap — the diffuse one from rg, scaled by _BumpScale, the
// specular one that the Kajiya-Kay lobes and the edge fade read from ba, scaled by
// _SpecBumpScale (hgrp-shading-model.md §3; probe 2026-09-03: both halves stay inside the unit
// disc). The keyword supersedes _NORMALMAP's _BumpMap, which is then never sampled.
// Off-stubs: `mapped`, the normal-map subsystem's normal (lighting/hgrp/normal.wgsl) — with
// _NORMALMAP alone the hair shader lights and strands through that one normal.
fn hgrp_hair_diffuse_normal(
    world_normal: vec3<f32>,
    world_tangent: vec3<f32>,
    world_bitangent: vec3<f32>,
    uv: vec2<f32>,
    mapped: vec3<f32>,
) -> vec3<f32> {
    let n = normalize(world_normal);
    let tbn = mat3x3<f32>(normalize(world_tangent), normalize(world_bitangent), n);
    let encoded = textureSample(split_normal_map, base_sampler, uv).rg;
    return hgrp_split_normal(tbn, encoded, hgrp_material.bump_scale);
}

fn hgrp_hair_spec_normal(
    world_normal: vec3<f32>,
    world_tangent: vec3<f32>,
    world_bitangent: vec3<f32>,
    uv: vec2<f32>,
    mapped: vec3<f32>,
) -> vec3<f32> {
    let n = normalize(world_normal);
    let tbn = mat3x3<f32>(normalize(world_tangent), normalize(world_bitangent), n);
    let encoded = textureSample(split_normal_map, base_sampler, uv).ba;
    return hgrp_split_normal(tbn, encoded, hgrp_material.spec_bump_scale);
}
