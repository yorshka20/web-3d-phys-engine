// A FlowMaterial (material/flow.ts) drawn once per instance of an InstanceBatch: unlit,
// alpha-blended, its sweep and arrow layers travelling along V with the scene clock. An
// instance with a colour in its params.zw (frame/types.ts encodeInstanceEmission) is tinted
// by it.

struct InstanceInput {
    @location(8) row0: vec4<f32>,
    @location(9) row1: vec4<f32>,
    @location(10) row2: vec4<f32>,
    @location(11) params: vec4<f32>,
}

struct FlowMaterial {
    // rgb: tint; a: the body's opacity
    color: vec4<f32>,
    // x: speed, y: spacing, z: intensity; w: the rims' intensity
    sweep: vec4<f32>,
    // x: speed, y: spacing, z: intensity
    arrows: vec4<f32>,
    // x: the arrow's cell, y: the atlas's columns
    arrow_cell: vec4<f32>,
}

// materials/GltfInstanced.wgsl InstanceBatchUniforms
struct InstanceBatchUniforms {
    atlas: vec4<f32>,
    ghost: vec4<f32>,
    // x: the carry speed, V units per second; y: 1 when it is set
    flow: vec4<f32>,
}

struct FlowVertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) tint: vec3<f32>,
}

@group(0) @binding(0) var<uniform> time_data: TimeUniforms;
@group(1) @binding(0) var<uniform> mvp: MVPUniforms;
@group(1) @binding(1) var<uniform> batch: InstanceBatchUniforms;
@group(2) @binding(0) var<uniform> material: FlowMaterial;
@group(2) @binding(1) var body_texture: texture_2d<f32>;
@group(2) @binding(2) var sweep_texture: texture_2d<f32>;
@group(2) @binding(3) var arrow_texture: texture_2d<f32>;
@group(2) @binding(4) var clamp_sampler: sampler;
@group(2) @binding(5) var repeat_sampler: sampler;

@vertex
fn vs_main(input: GLTFVertexInput, instance: InstanceInput) -> FlowVertexOutput {
    var output: FlowVertexOutput;
    let local = vec4<f32>(input.position, 1.0);
    let world = vec3<f32>(dot(instance.row0, local), dot(instance.row1, local), dot(instance.row2, local));
    output.position = mvp.projection_matrix * mvp.view_matrix * vec4<f32>(world, 1.0);
    output.uv = input.texcoord_0;
    output.tint = vec3<f32>(1.0);
    if instance.params.w > 0.0 {
        let packed = u32(instance.params.z);
        let hue = vec3<f32>(f32((packed >> 16u) & 255u), f32((packed >> 8u) & 255u), f32(packed & 255u));
        output.tint = hue / 255.0 * instance.params.w;
    }
    return output;
}

// A layer's coordinate along V: one period per spacing, moved by speed × time toward the
// textures' top (decreasing V), where an arrow's tip points
fn travel(v: f32, speed: f32, spacing: f32) -> f32 {
    return (v + time_data.time * speed) / max(spacing, 1e-3);
}

@fragment
fn fs_main(input: FlowVertexOutput) -> @location(0) vec4<f32> {
    let uv = input.uv;
    let body = textureSample(body_texture, clamp_sampler, uv);

    let sweep_uv = vec2<f32>(uv.x, travel(uv.y, material.sweep.x, material.sweep.y));
    let sweep = textureSample(sweep_texture, repeat_sampler, sweep_uv).r;

    let columns = max(material.arrow_cell.y, 1.0);
    // The arrows show what the surface carries, so they move with it when the batch says how fast
    let arrow_speed = select(material.arrows.x, batch.flow.x, batch.flow.y > 0.5);
    let arrow_v = travel(uv.y, arrow_speed, material.arrows.y);
    let arrow_uv = vec2<f32>((material.arrow_cell.x + uv.x) / columns, fract(arrow_v));
    // The unwrapped coordinate's gradients: the wrap at each period must not pick the smallest mip
    let arrow_grad = vec2<f32>(uv.x / columns, arrow_v);
    let arrow = textureSampleGrad(
        arrow_texture,
        clamp_sampler,
        arrow_uv,
        dpdx(arrow_grad),
        dpdy(arrow_grad),
    ).r;

    let rim = body.r * material.sweep.w;
    let glow = rim + sweep * material.sweep.z;
    let lit = arrow * material.arrows.z;
    let rgb = material.color.rgb * input.tint * (1.0 + glow) + vec3<f32>(lit);
    let alpha = body.g * clamp(material.color.a + max(glow, lit), 0.0, 1.0);
    if batch.ghost.a > 0.0 {
        return vec4<f32>(mix(rgb, batch.ghost.rgb, 0.6), alpha * batch.ghost.a);
    }
    return vec4<f32>(rgb, alpha);
}
