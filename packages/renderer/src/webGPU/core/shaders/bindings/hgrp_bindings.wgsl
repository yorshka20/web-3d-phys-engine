// Bindings shared by every HGRP variant shader: groups 0 (time), 1 (per-draw transform) and
// 3 (per-frame globals). Group 2 — the material uniform block, texture slots and shared
// samplers — is generated per permutation from the material contract (material/hgrp/wgsl.ts)
// and included alongside this fragment. A shader may leave declared bindings unused (the VFX
// variant takes no rim, so it never reads scene_depth).

// Group 0: Global uniforms (Time)
@group(0) @binding(0) var<uniform> time_data: TimeUniforms;

// Group 1: per-draw vertex transform — the MVP uniform plus the skeletal joint palette
// (skinning math in core/gltf_skinning.wgsl; non-skinned draws bind a single identity).
@group(1) @binding(0) var<uniform> mvp: MVPUniforms;
@group(1) @binding(1) var<storage, read> joint_matrices: array<mat4x4<f32>>;
@group(1) @binding(2) var<storage, read> morph_targets: GLTFMorphTargets;
@group(1) @binding(3) var<storage, read> morph_weights: array<f32>;

// Group 3: per-frame globals — the depth-prepass texture (cleared to the far plane where
// nothing was drawn; the hair variant's engine rim is a screen-space depth rim, off in the
// captured frame, so no material shader reads it yet), the scene lighting block and the
// material debug view.
@group(3) @binding(0) var scene_depth: texture_depth_2d;
@group(3) @binding(1) var<uniform> scene_lighting: SceneLighting;
@group(3) @binding(2) var<uniform> hgrp_debug: HGRPDebugView;
// The character light rig (renderer/sceneLights.ts). The buffer is allocated at its capacity
// and only the first scene_lighting.env_params.w entries hold this frame's lights, so the
// count comes from the uniform rather than from arrayLength.
@group(3) @binding(3) var<storage, read> punctual_lights: array<HGRPPunctualLight>;
// The character self-shadow map (lighting/hgrp_shadow.wgsl): depth from the key light, read
// through a non-filtering sampler — the filter gathers raw depths to measure the blockers'
// distance, which a comparison sampler would hide.
@group(3) @binding(4) var character_shadow_map: texture_depth_2d;
@group(3) @binding(5) var character_shadow_sampler: sampler;
// The baked environment (renderer/passes/EnvironmentBakePass.ts): the IBL cubemap standing in
// for `_CharMaxCubemap`, its trilinear sampler, and the probe's spherical harmonics
@group(3) @binding(6) var hgrp_env_map: texture_cube<f32>;
@group(3) @binding(7) var hgrp_env_sampler: sampler;
@group(3) @binding(8) var<storage, read> hgrp_environment: HGRPEnvironmentSH;
// Scene color as it stood before the distortion objects draw (the game's _SceneColorTexture,
// copied once per frame after the transparent walk), and the linear clamp sampler the game
// reads it with. Only the distortion shaders (VFXRefract, VFXRadialBlur) sample it.
@group(3) @binding(9) var scene_color_copy: texture_2d<f32>;
@group(3) @binding(10) var scene_color_sampler: sampler;
// The character rain textures (renderer/sceneWeather.ts), one layer each: 0 cloth drops,
// 1 cloth streaks, 2 face drip, 3 face droplet; read through the game's sampler_LinearRepeat
@group(3) @binding(11) var character_rain_textures: texture_2d_array<f32>;
@group(3) @binding(12) var character_rain_sampler: sampler;
// The character snow texture: xy normal, z coverage threshold, w how much the snow darkens
// dark cloth
@group(3) @binding(13) var character_snow_texture: texture_2d<f32>;
