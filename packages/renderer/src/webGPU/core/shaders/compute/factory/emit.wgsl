// After a frame's ticks: the belt items and the pipes' fluid of a factory as instance records
// (emit, one thread per line), then their counts into the indirect draws (finish). Reads the
// belt-line tables every tick program provides (FACTORY_EMIT_TABLES).

// MESH_INSTANCE records: three rows of an affine transform, then params (x: atlas cell)
@group(0) @binding(3) var<storage, read_write> cargo: array<vec4f>;
// Records written: [0] the cargo's, [1] the fluid's
@group(0) @binding(4) var<storage, read_write> counts: array<atomic<u32>>;
// drawIndexedIndirect arguments, five per draw: the instance count is written here, the rest
// by the draws' stage
@group(0) @binding(5) var<storage, read_write> cargo_args: array<u32>;
// MESH_INSTANCE records of the pipes' fluid: params.zw its tint
@group(0) @binding(6) var<storage, read_write> fluid: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> fluid_args: array<u32>;

// A direction's unit vector: 0 = +z, 1 = +x, 2 = -z, 3 = -x
fn dir_vector(dir: i32) -> vec2f {
  let x = select(0.0, select(-1.0, 1.0, dir == 1), dir == 1 || dir == 3);
  let z = select(0.0, select(-1.0, 1.0, dir == 0), dir == 0 || dir == 2);
  return vec2f(x, z);
}

// Every belt item as an instance record: from the middle of its cell's entry edge to the cell
// centre, then to the middle of the exit edge, facing the way it moves, so it turns on corners
@compute @workgroup_size(64)
fn emit(@builtin(global_invocation_id) id: vec3u) {
  let line = i32(id.x);
  if (line >= p.line_count) {
    return;
  }
  let items = s(p.s_line_items, line);
  if (items == 0) {
    return;
  }
  if (g(p.g_line_pipe, line) != 0) {
    emit_fluid(line, items);
    return;
  }
  let first = atomicAdd(&counts[0], u32(items));
  let cells = g(p.g_line_cell_count, line);
  let cell_units = g(p.g_line_length, line) / cells;
  let head_cell = g(p.g_line_cell_start, line) + cells - 1;
  let capacity = g(p.g_line_capacity, line);
  let base = g(p.g_line_item_start, line);
  let head = s(p.s_line_head, line);
  for (var i = 0; i < items; i++) {
    let record = first + u32(i);
    if (record >= p.cargo_capacity) {
      return;
    }
    let slot = base + (head + i) % capacity;
    let pos = s(p.s_item_pos, slot);
    let k = min(pos / cell_units, cells - 1);
    let cell = head_cell - k;
    let from_exit = f32(pos - k * cell_units) / f32(cell_units);
    var dir = g(p.g_cell_in_dir, cell);
    if (from_exit < 0.5) {
      dir = g(p.g_cell_out_dir, cell);
    }
    let d = dir_vector(dir);
    let dx = d.x;
    let dz = d.y;
    let along = 0.5 - from_exit;
    let x = f32(g(p.g_cell_xz, cell * 2)) + dx * along;
    let z = f32(g(p.g_cell_xz, cell * 2 + 1)) + dz * along;
    let o = record * 4u;
    cargo[o] = vec4f(dz, 0.0, dx, x);
    cargo[o + 1u] = vec4f(0.0, 1.0, 0.0, p.cargo_height);
    cargo[o + 2u] = vec4f(-dx, 0.0, dz, z);
    cargo[o + 3u] = vec4f(f32(g(p.g_icon_cell, s(p.s_item_id, slot))), 0.0, 0.0, 0.0);
  }
}

// Every cell of a pipe holding a unit, filled: its tubes as packages/ecs factoryInstances.ts
// pipeSegments lays them, each facing the way the fluid flows
fn emit_fluid(line: i32, items: i32) {
  let cells = g(p.g_line_cell_count, line);
  let cell_units = g(p.g_line_length, line) / cells;
  let head_cell = g(p.g_line_cell_start, line) + cells - 1;
  let capacity = g(p.g_line_capacity, line);
  let base = g(p.g_line_item_start, line);
  let head = s(p.s_line_head, line);
  for (var i = 0; i < items; i++) {
    let slot = base + (head + i) % capacity;
    let k = min(s(p.s_item_pos, slot) / cell_units, cells - 1);
    let cell = head_cell - k;
    let in_dir = g(p.g_cell_in_dir, cell);
    let out_dir = g(p.g_cell_out_dir, cell);
    let corner = in_dir != out_dir;
    let segments = select(1u, 2u, corner);
    let first = atomicAdd(&counts[1], segments);
    if (first + segments > p.fluid_capacity) {
      return;
    }
    let item = s(p.s_item_id, slot);
    let tint = vec2f(
      f32(g(p.g_fluid_tint, item * 2)),
      bitcast<f32>(g(p.g_fluid_tint, item * 2 + 1)),
    );
    let centre = vec2f(f32(g(p.g_cell_xz, cell * 2)), f32(g(p.g_cell_xz, cell * 2 + 1)));
    if (!corner) {
      write_fluid(first, centre, dir_vector(in_dir), 1.0, tint);
    } else {
      let length = 0.5 + p.fluid_radius;
      let middle = (0.5 - p.fluid_radius) / 2.0;
      let into = dir_vector(in_dir);
      let out = dir_vector(out_dir);
      write_fluid(first, centre - into * middle, into, length, tint);
      write_fluid(first + 1u, centre + out * middle, out, length, tint);
    }
  }
}

// A tube along +z turned to face `d`, stretched `length` times along it and shrunk fluid_scale
// across
fn write_fluid(record: u32, at: vec2f, d: vec2f, length: f32, tint: vec2f) {
  let o = record * 4u;
  let across = p.fluid_scale;
  fluid[o] = vec4f(d.y * across, 0.0, d.x * length, at.x);
  fluid[o + 1u] = vec4f(0.0, across, 0.0, p.fluid_height);
  fluid[o + 2u] = vec4f(-d.x * across, 0.0, d.y * length, at.y);
  fluid[o + 3u] = vec4f(-1.0, 0.0, tint.x, tint.y);
}

@compute @workgroup_size(1)
fn finish() {
  let count = min(atomicLoad(&counts[0]), p.cargo_capacity);
  for (var d = 0u; d < p.draws; d++) {
    cargo_args[d * 5u + 1u] = count;
  }
  let fluids = min(atomicLoad(&counts[1]), p.fluid_capacity);
  for (var d = 0u; d < p.fluid_draws; d++) {
    fluid_args[d * 5u + 1u] = fluids;
  }
}
