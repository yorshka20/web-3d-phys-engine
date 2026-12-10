// The scene colour adjustment of the effects' VFXSceneDark (SceneColorAdjustmentStage.ts): a
// fullscreen triangle. fs_scale outputs zero, blended as dst x blend constant, so the colour
// already in the target is scaled by the constant the stage sets per frame. fs_saturate re-reads
// the target from its copy, lerps it from its luminance by the saturation and replaces the target
// with it, blended as src x blend constant (the scale).

struct SceneColorSaturation {
    // x: the saturation; yzw unused
    value: vec4<f32>,
}

@group(0) @binding(0) var scene_color_copy: texture_2d<f32>;
@group(0) @binding(1) var<uniform> saturation: SceneColorSaturation;

@vertex
fn vs_main(@builtin(vertex_index) vertex_index: u32) -> @builtin(position) vec4<f32> {
    var positions = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -3.0),
        vec2<f32>(3.0, 1.0),
        vec2<f32>(-1.0, 1.0),
    );
    return vec4<f32>(positions[vertex_index], 0.0, 1.0);
}

@fragment
fn fs_scale() -> @location(0) vec4<f32> {
    return vec4<f32>(0.0);
}

@fragment
fn fs_saturate(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
    let color = textureLoad(scene_color_copy, vec2<i32>(position.xy), 0).rgb;
    let luma = dot(color, vec3<f32>(0.2126729, 0.7151522, 0.072175));
    return vec4<f32>(mix(vec3<f32>(luma), color, saturation.value.x), 0.0);
}
