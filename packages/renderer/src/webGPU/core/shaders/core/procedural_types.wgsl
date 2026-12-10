// A procedural material (material/procedural.ts packProceduralMaterial)
struct ProceduralMaterial {
    // Linear RGB palette the shape picks each instance's colours from
    color0: vec4<f32>,
    color1: vec4<f32>,
    color2: vec4<f32>,
    // x: roughness, y: transmission
    surface: vec4<f32>,
    // The shape's own controls, each 0..1
    detail: vec4<f32>,
}

// renderer/instancing/InstanceStage batch uniforms, as far as the procedural family reads them
struct ProceduralBatchUniforms {
    atlas: vec4<f32>,
    ghost: vec4<f32>,
    flow: vec4<f32>,
    emission: vec4<f32>,
    emission_green: vec4<f32>,
    emission_blue: vec4<f32>,
    camera_clearance: vec4<f32>,
    // InstanceDrift: x the box's edge (0: no drift), y fall speed, z sway, w spin
    drift: vec4<f32>,
    // xyz: the wind's velocity; w: how long an instance lies on the ground (0: no ground)
    drift_wind: vec4<f32>,
    // x: the ground's world height
    drift_ground: vec4<f32>,
}

// What a shape computes for a point of its surface
struct ShapeSample {
    // Signed distance to the outline in texcoord units, negative inside
    distance: f32,
    albedo: vec3<f32>,
    // Tangent-space normal (x along u, y along v, z out of the surface)
    normal: vec3<f32>,
    // 0 where light passes freely, 1 where the surface is thick
    thickness: f32,
}
