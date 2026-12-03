// Vertex entry of VFXCharacterGrowing (materials/HGRPVfxCharacterGrowing.wgsl), transcribed
// from the game's vfxcharactergrowing ForwardOnly pass (b2): the host's mesh skinned like the
// body, plus a view-plane jitter confined to the cut-off band. The jitter is two value noises
// of uv0 × _VertexAnimationUVScale scrolled by frac(_Time.x × speed), on a 30-cell lattice,
// mapped to −1..1, scaled per axis by _VertexAnimationScale and by the band weight — which the
// game measures at the UNSKINNED position through the object-to-world matrix, as here.

// Invariant like the host's position (core/gltf_types.wgsl): the overlay is depth-tested
// LessEqual against the host's own depth, so both must round the same way.
struct HGRPVfxCharacterGrowingVaryings {
    @builtin(position) @invariant position: vec4<f32>,
    @location(0) world_position: vec3<f32>,
    @location(1) world_normal: vec3<f32>,
}

fn hgrp_vfxgrowing_hash(cell: vec2<f32>) -> f32 {
    // HLSL fmod (sign of the dividend); the lattice is non-negative wherever the UVs are
    let wrapped = cell - 1024.0 * trunc(cell / 1024.0);
    return fract(sin(dot(wrapped, vec2<f32>(12.9898, 78.233))) * 43758.547);
}

fn hgrp_vfxgrowing_noise(uv: vec2<f32>) -> f32 {
    let cell = floor(uv);
    let f = fract(uv);
    let s = f * f * (vec2<f32>(3.0) - 2.0 * f);
    let h00 = hgrp_vfxgrowing_hash(cell);
    let h10 = hgrp_vfxgrowing_hash(cell + vec2<f32>(1.0, 0.0));
    let h01 = hgrp_vfxgrowing_hash(cell + vec2<f32>(0.0, 1.0));
    let h11 = hgrp_vfxgrowing_hash(cell + vec2<f32>(1.0, 1.0));
    return mix(h00, h10, s.x) + (h01 - h00) * s.y * (1.0 - s.x) + (h11 - h10) * s.x * s.y;
}

// The band around the cut-off plane where the surface shows: 1 within ±_CutOffWidth of
// _CutOffPosY, easing out over _CutOffTransition (d: the point's position along the axis).
fn hgrp_vfxgrowing_band(d: f32) -> f32 {
    let p = hgrp_vfxcharactergrowing;
    let t = p.cut_off_transition;
    return clamp(
        smoothstep(d, d + t, p.cut_off_pos + p.cut_off_width + t) -
            smoothstep(d, d + t, p.cut_off_pos - p.cut_off_width),
        0.0,
        1.0,
    );
}

@vertex
fn vs_main(input: GLTFVertexInput) -> HGRPVfxCharacterGrowingVaryings {
    let p = hgrp_vfxcharactergrowing;
    let base = hgrp_vertex_output(input);

    // _Time.x is seconds ÷ 20
    let lattice = (hgrp_unity_uv(input.texcoord_0) * vec2<f32>(p.jitter_uv_scale_x, p.jitter_uv_scale_y) +
        vec2<f32>(fract(time_data.time / 20.0 * p.jitter_speed))) * 30.0;
    let noise = vec2<f32>(hgrp_vfxgrowing_noise(lattice), hgrp_vfxgrowing_noise(lattice.yx)) * 2.0 -
        vec2<f32>(1.0);
    let bind_world = (mvp.model_matrix * vec4<f32>(input.position, 1.0)).xyz;
    let band = hgrp_vfxgrowing_band(dot(bind_world, p.cut_off_direction.xyz));
    let view_offset = vec2<f32>(p.jitter_scale_x, p.jitter_scale_y) * noise * band;
    // The view-space offset in world space: the view rotation's inverse is its transpose
    let view_rotation = mat3x3<f32>(
        mvp.view_matrix[0].xyz,
        mvp.view_matrix[1].xyz,
        mvp.view_matrix[2].xyz,
    );
    let world_offset = vec3<f32>(view_offset, 0.0) * view_rotation;

    var out: HGRPVfxCharacterGrowingVaryings;
    out.world_position = base.world_position + world_offset;
    out.position = mvp.projection_matrix * mvp.view_matrix * vec4<f32>(out.world_position, 1.0);
    out.world_normal = base.world_normal;
    return out;
}
