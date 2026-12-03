// Unlit particle: texture (with texture-sheet blending) x instance color x material albedo,
// written premultiplied. `additive` lowers the written alpha toward 0, which under the
// premultiplied blend (One, OneMinusSrcAlpha) turns the same draw into an additive one —
// the way HGRP's VFX shaders get additive particles without a second blend state.

// Group 2: the regular material family's texture group
@group(2) @binding(0) var particle_texture: texture_2d<f32>;
@group(2) @binding(1) var particle_sampler: sampler;

// Group 3: the regular material family's material group (shader_params at binding 1 is
// generated from runtimeParams)
@group(3) @binding(0) var<uniform> material: MaterialUniforms;

struct ParticleUnlitVaryings {
    @builtin(position) clip_position: vec4<f32>,
    @location(0) color: vec4<f32>,
    @location(1) uv: vec2<f32>,
    @location(2) uv_next: vec2<f32>,
    @location(3) frame_blend: f32,
}

@vertex
fn vs_main(input: ParticleVertexInput) -> ParticleUnlitVaryings {
    let particle = particle_expand(input);
    var out: ParticleUnlitVaryings;
    out.clip_position = mvp.mvp_matrix * vec4<f32>(particle.position_ws, 1.0);
    out.color = input.inst_color * material.albedo;
    out.uv = particle.uv;
    out.uv_next = particle.uv_next;
    out.frame_blend = particle.frame_blend;
    return out;
}

@fragment
fn fs_main(in: ParticleUnlitVaryings) -> @location(0) vec4<f32> {
    let current = textureSample(particle_texture, particle_sampler, in.uv);
    let next = textureSample(particle_texture, particle_sampler, in.uv_next);
    let texel = mix(current, next, in.frame_blend * shader_params.frameBlending);
    let color = texel * in.color;
    let coverage = clamp(color.a, 0.0, 1.0);
    return vec4<f32>(color.rgb * shader_params.intensity * coverage, coverage * (1.0 - shader_params.additive));
}
