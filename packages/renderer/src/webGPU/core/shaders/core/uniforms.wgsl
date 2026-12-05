// Core uniform structures for all shaders
// This fragment contains the fundamental uniform structures

// Time-related uniforms
struct TimeUniforms {
    time: f32,
    delta_time: f32,
    frame_count: u32,
    padding: u32,
}

// MVP matrix uniforms
struct MVPUniforms {
    mvp_matrix: mat4x4<f32>,           // Model * View * Projection
    model_matrix: mat4x4<f32>,         // Model transformation
    view_matrix: mat4x4<f32>,          // View transformation  
    projection_matrix: mat4x4<f32>,    // Projection transformation
    normal_matrix: mat4x4<f32>,        // adjoint of model_matrix
    camera_pos: vec3<f32>,             // Camera position
    camera_forward: vec3<f32>,         // Camera forward direction
    camera_up: vec3<f32>,              // Camera up direction
    camera_right: vec3<f32>,           // Camera right direction
    // The draw's weather (RenderData.environmentEffect): rain, wet below the waterline, wet all
    // over, snow, each 0..1 — the client's per-draw unity_Float4x5_Param2.x, unpacked
    environment_effect: vec4<f32>,
    // x: the waterline's world height (unity_Float4x5_Param2.y); yzw unused
    environment_waterline: vec4<f32>,
}

// Per-frame scene lighting for the HGRP family (renderer/sceneSettings.ts packSceneLighting).
// The fields are what the decompiled character shader reads from its engine globals
// (learnings hgrp-decompiled-formulas.md §0): the key light, and the `_CharacterParams*`
// constants under their game names, so every constant in lighting/hgrp_npr.wgsl points back
// at a row of that table. The environment itself (cubemap and probe) is not here: it is baked
// into the frame group's bindings 6-8 (renderer/passes/EnvironmentBakePass.ts).
struct SceneLighting {
    // xyz: L, toward the key light (unit); w: _CharacterParams11.w, the ramp coordinate bias
    light_dir: vec4<f32>,
    // rgb: key light color x intensity (Lc); w: the ambient intensity the probe path yields —
    // the scene probe's peak irradiance x _EnvironmentGlobalParams0.x in the game, the level the
    // baked environment is scaled to here (sceneSettings.ambientIntensity)
    light_color: vec4<f32>,
    // _CharacterParams0: y lighting multiplier, z shadow multiplier, w IBL multiplier (x unread)
    character_params0: vec4<f32>,
    // _CharacterParams6 (xyz): hemisphere axis
    hemi_axis: vec4<f32>,
    // _CharacterParams7 (xyz): hemisphere bias, scale, floor
    hemi_params: vec4<f32>,
    // xy: cos / sin of the environment's rotation about the up axis (sceneEnvironment.yaw);
    // z the scene exposure the post pass multiplies in (sceneSettings.exposure), for a material
    // that must come out as authored regardless; w the number of lights the punctual light
    // buffer holds (renderer/sceneLights.ts)
    env_params: vec4<f32>,
    // The character shadow map's light camera (passes/CharacterShadowPass.ts), zero-to-one depth
    light_view_proj: mat4x4<f32>,
    // x: one shadow-map texel in uv; y unused; z: strength; w: 1 when the map holds this
    // frame's casters
    shadow_params: vec4<f32>,
    // The lookup's offsets in world units before its slope scaling: x along the normal, y
    // toward the light; zw unused
    shadow_params2: vec4<f32>,
    // x: the frame offset of dithered coverage — the TAA frame index while TAA accumulates
    // (the game's _TaaFrameInfo.z), 0 otherwise so the pattern holds still; y: the character
    // rain textures' triplanar tiling (_CharacterParams10.z, renderer/sceneWeather.ts); z: world
    // units per metre (sceneSettings.worldUnitsPerMetre); w unused
    frame_params: vec4<f32>,
}

// The baked environment probe (renderer/passes/EnvironmentBakePass.ts, passes/environment_bake.wgsl
// cs_sh): L1 spherical harmonics per channel in Unity's SHAr/SHAg/SHAb layout — dot(sh, (N, 1))
// is a white Lambertian surface's reflected radiance — and x of `peak` the probe path's
// irradiance along the dominant direction, which the shading normalizes the level against.
struct HGRPEnvironmentSH {
    r: vec4<f32>,
    g: vec4<f32>,
    b: vec4<f32>,
    peak: vec4<f32>,
}

// One light of the character light rig, as renderer/sceneLights.ts packs it — the game's
// `_LightDataBuffer_PunctualLightData` in our own field order (its layout is a packed
// half-float affair the rip's C# side owns). `npr_type` selects one of the four character-light
// formulas and `npr_params` is that type's parameter row; the meanings are in sceneLights.ts.
struct HGRPPunctualLight {
    // xyz: world position; w: range, beyond which the light is skipped
    position_range: vec4<f32>,
    // rgb: linear color x intensity; w: the falloff exponent (< 0 selects the URP curve)
    color_falloff: vec4<f32>,
    // xyz: the direction a spot light shines; w: cos of its outer angle
    spot_dir_cos_outer: vec4<f32>,
    // x: 1 / (cos inner - cos outer); y: npr type; z: specular multiplier; w: 1 for a spot
    spot_scale_type: vec4<f32>,
    npr_params: vec4<f32>,
}

// Material debug view (renderer/sceneSettings.ts packHGRPDebugView): x = texture slot id
// (index in the HGRP_TEXTURE_SLOTS registry, -1 = off), y = channel mode
// (core/hgrp_debug.wgsl). The generated per-permutation hgrp_debug_view switches on x.
struct HGRPDebugView {
    view: vec4<f32>,
}

// Standard PBR material uniforms
struct MaterialUniforms {
    albedo: vec4<f32>,
    metallic: f32,
    roughness: f32,
    emissive: vec4<f32>,
    emissive_intensity: f32,
}

// PMX-specific material uniforms
struct PMXMaterialUniforms {
    diffuse: vec4<f32>,
    specular: vec3<f32>,
    shininess: f32,
    ambient: vec3<f32>,
    edge_color: vec4<f32>,
    edge_size: f32,
    alpha: f32,
    toon_flag: f32,
    env_flag: f32,
    sphere_mode: f32,
    padding: f32,
}

// Field order must match PMX_SHADING_PARAM_SCHEMA in ShadingParamsManager.ts —
// the buffer is packed in schema order.
struct PMXShadingParams {
    light_dir: vec3<f32>,
    ambient_strength: f32,
    emission_intensity: f32,
    diffuse_floor: f32,
    diffuse_gain: f32,
    min_brightness: f32,
    specular_scale_dark: f32,
    specular_scale_bright: f32,
    env_reflection_strength: f32,
    normal_strength: f32,
    normal_threshold: f32,
    saturation: f32,
    _pad0: f32,
    _pad1: f32,
}
