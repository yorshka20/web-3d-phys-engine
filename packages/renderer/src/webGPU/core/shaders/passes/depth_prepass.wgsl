// Depth-only prepass: renders the HGRP character into a sampleable depth texture that the
// forward pass reads for screen-space effects (depth rim). Standalone source (imported
// directly by DepthPrepass.ts, same rule as tonemap.wgsl — a fixed single-pipeline pass
// does not go through the material-shader registration machinery), so structs are declared
// here. The uniform declares only the leading matrices of MVPUniforms — a shader-side
// struct smaller than the bound buffer is valid, and the position transform must match
// hgrp_vertex.wgsl (projection * view * model) so prepass and forward depths agree.

struct PrepassMVPUniforms {
    mvp_matrix: mat4x4<f32>,
    model_matrix: mat4x4<f32>,
    view_matrix: mat4x4<f32>,
    projection_matrix: mat4x4<f32>,
}

@group(0) @binding(0) var<uniform> mvp: PrepassMVPUniforms;
// Same joint palette as the forward pass (group 1 there, group 0 here — this pass binds only
// the MVP group). gltf_skin_matrix comes from core/gltf_skinning.wgsl, prepended by
// DepthPrepass.ts so the skinning math has one definition.
@group(0) @binding(1) var<storage, read> joint_matrices: array<mat4x4<f32>>;
// The morph targets and weights of the same group (gltf_morph_position from
// core/gltf_morphing.wgsl, prepended with the skinning math)
@group(0) @binding(2) var<storage, read> morph_targets: GLTFMorphTargets;
@group(0) @binding(3) var<storage, read> morph_weights: array<f32>;

@vertex
fn vs_main(
    @location(0) position: vec3<f32>,
    @location(5) joints_0: vec4<u32>,
    @location(6) weights_0: vec4<f32>,
    @builtin(vertex_index) vertex_index: u32,
) -> @builtin(position) vec4<f32> {
    let skin = gltf_skin_matrix(joints_0, weights_0);
    return mvp.projection_matrix * mvp.view_matrix * mvp.model_matrix * skin *
        vec4<f32>(gltf_morph_position(vertex_index, position), 1.0);
}

// A dissolving material (VFX_CHARACTER_DISSOLVE) leaves depth only where its color pass keeps
// the pixel: passes/hgrp_dissolve_clip.wgsl, spliced in by DepthPrepass.ts.
@vertex
fn vs_dissolve(
    @location(0) position: vec3<f32>,
    @location(2) texcoord_0: vec2<f32>,
    @location(3) texcoord_1: vec2<f32>,
    @location(5) joints_0: vec4<u32>,
    @location(6) weights_0: vec4<f32>,
    @builtin(vertex_index) vertex_index: u32,
) -> HGRPDissolveClipVertexOutput {
    let skin = gltf_skin_matrix(joints_0, weights_0);
    let world = mvp.model_matrix * skin * vec4<f32>(gltf_morph_position(vertex_index, position), 1.0);
    var output: HGRPDissolveClipVertexOutput;
    output.position = mvp.projection_matrix * mvp.view_matrix * world;
    output.texcoord_0 = texcoord_0;
    output.texcoord_1 = texcoord_1;
    output.world_position = world.xyz;
    return output;
}

@fragment
fn fs_dissolve(input: HGRPDissolveClipVertexOutput) {
    hgrp_dissolve_clip(input, mvp.view_matrix, mvp.model_matrix[3].xyz);
}
