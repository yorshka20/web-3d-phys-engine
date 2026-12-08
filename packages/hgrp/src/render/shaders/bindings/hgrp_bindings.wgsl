// Bindings shared by every HGRP variant shader: groups 0 (time) and 1 (per-draw transform);
// group 3, the per-frame globals, is bindings/shading_frame_bindings.wgsl. Group 2 — the material
// uniform block, texture slots and shared samplers — is generated per permutation from the
// material contract (render/material/wgsl.ts) and included alongside this fragment.

// Group 0: Global uniforms (Time)
@group(0) @binding(0) var<uniform> time_data: TimeUniforms;

// Group 1: per-draw vertex transform — the MVP uniform plus the skeletal joint palette
// (skinning math in core/gltf_skinning.wgsl; non-skinned draws bind a single identity).
@group(1) @binding(0) var<uniform> mvp: MVPUniforms;
@group(1) @binding(1) var<storage, read> joint_matrices: array<mat4x4<f32>>;
@group(1) @binding(2) var<storage, read> morph_targets: GLTFMorphTargets;
@group(1) @binding(3) var<storage, read> morph_weights: array<f32>;
