// An IconMaterial (material/icon.ts) drawn once per instance of an InstanceBatch: the
// instance's atlas cell on a rounded plate, unlit and alpha-blended, on the unit quad stretched
// to the cell's aspect.

struct InstanceInput {
    @location(8) row0: vec4<f32>,
    @location(9) row1: vec4<f32>,
    @location(10) row2: vec4<f32>,
    @location(11) params: vec4<f32>,
}

struct IconMaterial {
    // rgb: the plate's colour; a: its opacity
    backing: vec4<f32>,
    // x: height (m), y: padding, z: corner radius, w: 1 faces the camera, 0 lies in the ground plane
    shape: vec4<f32>,
    // x: width over height
    extent: vec4<f32>,
}

// materials/GltfInstanced.wgsl InstanceBatchUniforms
struct InstanceBatchUniforms {
    atlas: vec4<f32>,
    ghost: vec4<f32>,
    flow: vec4<f32>,
}

struct IconVertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) @interpolate(flat) cell: f32,
}

@group(0) @binding(0) var<uniform> time_data: TimeUniforms;
@group(1) @binding(0) var<uniform> mvp: MVPUniforms;
@group(1) @binding(1) var<uniform> batch: InstanceBatchUniforms;
@group(1) @binding(2) var atlas_texture: texture_2d<f32>;
@group(1) @binding(3) var atlas_sampler: sampler;
@group(2) @binding(0) var<uniform> material: IconMaterial;

@vertex
fn vs_main(input: GLTFVertexInput, instance: InstanceInput) -> IconVertexOutput {
    var output: IconVertexOutput;
    let center = vec3<f32>(instance.row0.w, instance.row1.w, instance.row2.w);
    let edge = material.shape.x * length(instance.row0.xyz);
    let stretch = vec2<f32>(material.extent.x, 1.0);
    let corner = input.position.xy * stretch * edge;
    var world: vec3<f32>;
    if material.shape.w > 0.5 {
        // The view matrix's first two rows are the camera's right and up in world space
        let right = vec3<f32>(mvp.view_matrix[0][0], mvp.view_matrix[1][0], mvp.view_matrix[2][0]);
        let up = vec3<f32>(mvp.view_matrix[0][1], mvp.view_matrix[1][1], mvp.view_matrix[2][1]);
        // Moved toward the camera and shrunk by as much, so it covers what it would have at
        // `center`, only in front of it
        let distance = length(mvp.camera_pos - center);
        let moved = min(instance.params.y, 0.9 * distance);
        let shrink = (distance - moved) / max(distance, 1e-4);
        let toward = (mvp.camera_pos - center) / max(distance, 1e-4);
        world = center + toward * moved + (right * corner.x + up * corner.y) * shrink;
    } else {
        let local = vec4<f32>(input.position.x * stretch.x, 0.0, input.position.y, 0.0) * material.shape.x;
        world = center + vec3<f32>(dot(instance.row0, local), dot(instance.row1, local), dot(instance.row2, local));
    }
    output.position = mvp.projection_matrix * mvp.view_matrix * vec4<f32>(world, 1.0);
    output.uv = input.texcoord_0;
    output.cell = instance.params.x;
    return output;
}

// Signed distance from p to a rounded square of half edge h and corner radius r, both centred
fn rounded_square(p: vec2<f32>, h: f32, r: f32) -> f32 {
    let q = abs(p) - vec2<f32>(h - r);
    return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

@fragment
fn fs_main(input: IconVertexOutput) -> @location(0) vec4<f32> {
    let padding = material.shape.y;
    let inner = (input.uv - vec2<f32>(padding)) / max(1.0 - 2.0 * padding, 1e-3);
    let columns = batch.atlas.x;
    let cell_xy = vec2<f32>(input.cell - columns * floor(input.cell / columns), floor(input.cell / columns));
    let inside = all(inner >= vec2<f32>(0.0)) && all(inner <= vec2<f32>(1.0));
    let icon = textureSampleLevel(
        atlas_texture,
        atlas_sampler,
        (cell_xy + clamp(inner, vec2<f32>(0.0), vec2<f32>(1.0))) / batch.atlas.xy,
        0.0,
    );
    let icon_alpha = select(0.0, icon.a, inside);

    let distance = rounded_square(input.uv - vec2<f32>(0.5), 0.5, material.shape.z);
    let plate = material.backing.a * (1.0 - smoothstep(-fwidth(distance), 0.0, distance));
    let alpha = icon_alpha + plate * (1.0 - icon_alpha);
    if alpha <= 0.0 {
        discard;
    }
    let rgb = (icon.rgb * icon_alpha + material.backing.rgb * plate * (1.0 - icon_alpha)) / alpha;
    if batch.ghost.a > 0.0 {
        return vec4<f32>(mix(rgb, batch.ghost.rgb, 0.6), alpha * batch.ghost.a);
    }
    return vec4<f32>(rgb, alpha);
}
