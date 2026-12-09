// Needs core/instance_cull_types.wgsl. Layout: InstanceCullStage's.

@group(0) @binding(0) var<uniform> cull_view: CullView;
@group(0) @binding(1) var<storage, read> cull_spheres: array<vec4f>;
@group(0) @binding(2) var<storage, read> cull_draws: array<u32>;
@group(0) @binding(3) var<storage, read> cull_source: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> cull_visible: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> cull_args: array<atomic<u32>>;
// Per draw: its first record, its record count
@group(0) @binding(6) var<storage, read> cull_ranges: array<u32>;
