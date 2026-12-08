// Varyings of the effect shaders that shade through the Default Lit model
// (materials/HGRPVfxDitherAlpha.wgsl, HGRPLitEffect.wgsl): the world frame the normal map and
// the lighting read, TEXCOORD0/1 as the effect shaders read them (float4) and the vertex color.
// VFXDitherAlpha moves the vertex only by its own push (_USE_VERTOFFSET): its camera offset
// (_VertCameraOffset) is no material property, so 0.

struct HGRPLitEffectVaryings {
    @builtin(position) position: vec4<f32>,
    @location(0) world_position: vec3<f32>,
    @location(1) world_normal: vec3<f32>,
    // xyz the world tangent, w the bitangent sign; zero where the renderer feeds no tangent
    // (no particle system enables the tangent stream), which leaves a normal map's xy unread
    @location(2) world_tangent: vec4<f32>,
    @location(3) texcoord0: vec4<f32>,
    @location(4) texcoord1: vec4<f32>,
    @location(5) color: vec4<f32>,
}

fn hgrp_lit_effect_vertex(
    world_position: vec3<f32>,
    world_normal: vec3<f32>,
    world_tangent: vec4<f32>,
    texcoord0: vec4<f32>,
    texcoord1: vec4<f32>,
    color: vec4<f32>,
) -> HGRPLitEffectVaryings {
    var out: HGRPLitEffectVaryings;
    out.position = mvp.projection_matrix * mvp.view_matrix * vec4<f32>(world_position, 1.0);
    out.world_position = world_position;
    out.world_normal = world_normal;
    out.world_tangent = world_tangent;
    out.texcoord0 = texcoord0;
    out.texcoord1 = texcoord1;
    out.color = color;
    return out;
}
