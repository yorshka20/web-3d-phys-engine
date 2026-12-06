// Character self-shadow map: the HGRP character rendered depth-only from the key light, which
// the forward pass samples as the occlusion term the character shading reads (the
// `_ScreenSpaceShadowMask.y` slot: hair onto the face, a sleeve onto an arm). Standalone source
// imported by CharacterShadowPass.ts, same rule as depth_prepass.wgsl, so its structs are
// declared here.
//
// The position transform is the LIGHT's view-projection times the draw's model matrix — the
// per-draw uniform's own mvp/view/projection are the camera's and are not read.

struct ShadowMVPUniforms {
    mvp_matrix: mat4x4<f32>,
    model_matrix: mat4x4<f32>,
    // The camera's view, read only by the dissolve clip's view-space UV
    view_matrix: mat4x4<f32>,
}

@group(0) @binding(0) var<uniform> mvp: ShadowMVPUniforms;
// The same joint palette the forward pass binds (group 1 there, group 0 here);
// gltf_skin_matrix comes from core/gltf_skinning.wgsl, prepended by the pass.
@group(0) @binding(1) var<storage, read> joint_matrices: array<mat4x4<f32>>;
// The morph targets and weights of the same group (gltf_morph_position from
// core/gltf_morphing.wgsl, prepended with the skinning math)
@group(0) @binding(2) var<storage, read> morph_targets: GLTFMorphTargets;
@group(0) @binding(3) var<storage, read> morph_weights: array<f32>;

struct ShadowCamera {
    light_view_proj: mat4x4<f32>,
}

@group(1) @binding(0) var<uniform> shadow_camera: ShadowCamera;

fn shadow_clip_position(
    position: vec3<f32>,
    joints_0: vec4<u32>,
    weights_0: vec4<f32>,
    vertex_index: u32,
) -> vec4<f32> {
    let skin = gltf_skin_matrix(joints_0, weights_0);
    return shadow_camera.light_view_proj * mvp.model_matrix * skin * vec4<f32>(gltf_morph_position(vertex_index, position), 1.0);
}

@vertex
fn vs_main(
    @location(0) position: vec3<f32>,
    @location(5) joints_0: vec4<u32>,
    @location(6) weights_0: vec4<f32>,
    @builtin(vertex_index) vertex_index: u32,
) -> @builtin(position) vec4<f32> {
    return shadow_clip_position(position, joints_0, weights_0, vertex_index);
}

// The cutout pipeline: alpha-tested casters discard where the surface does
// (material/hgrp hgrpShadowCutout), so a fur card shadows with its strands, not its rectangle.
struct ShadowCutout {
    base_map_st: vec4<f32>,
    // x threshold, y _BaseColor.a, z UV set (0 = uv0 tiled by base_map_st, 1 = raw uv1), w mip bias
    params: vec4<f32>,
}

@group(2) @binding(0) var<uniform> cutout: ShadowCutout;
@group(2) @binding(1) var cutout_map: texture_2d<f32>;
@group(2) @binding(2) var cutout_sampler: sampler;

struct CutoutVertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv0: vec2<f32>,
    @location(1) uv1: vec2<f32>,
}

@vertex
fn vs_cutout(
    @location(0) position: vec3<f32>,
    @location(2) texcoord_0: vec2<f32>,
    @location(3) texcoord_1: vec2<f32>,
    @location(5) joints_0: vec4<u32>,
    @location(6) weights_0: vec4<f32>,
    @builtin(vertex_index) vertex_index: u32,
) -> CutoutVertexOutput {
    var output: CutoutVertexOutput;
    output.position = shadow_clip_position(position, joints_0, weights_0, vertex_index);
    output.uv0 = texcoord_0;
    output.uv1 = texcoord_1;
    return output;
}

fn shadow_cutout_clip(uv0: vec2<f32>, uv1: vec2<f32>) {
    let st = cutout.base_map_st;
    let uv = select(hgrp_unity_st(uv0, st), uv1, cutout.params.z > 0.5);
    let alpha = textureSampleBias(cutout_map, cutout_sampler, uv, cutout.params.w).a * cutout.params.y;
    if alpha < cutout.params.x {
        discard;
    }
}

@fragment
fn fs_cutout(input: CutoutVertexOutput) {
    shadow_cutout_clip(input.uv0, input.uv1);
}

// Dissolving casters (VFX_CHARACTER_DISSOLVE) cast only what their color pass keeps:
// passes/hgrp_dissolve_clip.wgsl at group 3, spliced in by CharacterShadowPass.ts. The clip's
// view-space UV reads the camera's view, so the shadow holes line up with the visible ones.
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
    output.position = shadow_camera.light_view_proj * world;
    output.texcoord_0 = texcoord_0;
    output.texcoord_1 = texcoord_1;
    output.world_position = world.xyz;
    return output;
}

@fragment
fn fs_dissolve(input: HGRPDissolveClipVertexOutput) {
    hgrp_dissolve_clip(input, mvp.view_matrix, mvp.model_matrix[3].xyz);
}

@fragment
fn fs_cutout_dissolve(input: HGRPDissolveClipVertexOutput) {
    shadow_cutout_clip(input.texcoord_0, input.texcoord_1);
    hgrp_dissolve_clip(input, mvp.view_matrix, mvp.model_matrix[3].xyz);
}
