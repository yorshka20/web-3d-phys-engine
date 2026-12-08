// One fixed step of a factory simulation, node-parallel in three kernels (produce, accept,
// commit), then the belt items written as instance records (emit, finish). Needs
// generated/factory_params.wgsl. Layout: FactoryStage (compute/factory/factoryLayout.ts).
//
// This is the GPU twin of the simulation's CPU reference tick and must give exactly its
// integers: each phase reads only what earlier phases wrote, a node writes only its own state
// and its own links' fields (a link's offer and slot belong to its source, its acceptance to its
// receiver), so the result does not depend on how threads are scheduled.

@group(0) @binding(0) var<uniform> p: FactoryParams;
@group(0) @binding(1) var<storage, read> graph: array<i32>;
@group(0) @binding(2) var<storage, read_write> state: array<i32>;
// MESH_INSTANCE records: three rows of an affine transform, then params (x: atlas cell)
@group(0) @binding(3) var<storage, read_write> cargo: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> cargo_count: array<atomic<u32>>;
// drawIndexedIndirect arguments, five per draw: the instance count is written here, the rest
// by the draws' stage
@group(0) @binding(5) var<storage, read_write> cargo_args: array<u32>;

const NODE_LINE = 0;
const NODE_CRAFTER = 1;
const NODE_MINER = 2;
const NODE_STORAGE = 3;
const NODE_DEPOT = 4;
const NODE_DEPOT_DOOR = 5;

const STATUS_IDLE = 0;
const STATUS_WORKING = 1;
const STATUS_BLOCKED = 2;

// A direction's unit vector: 0 = +z, 1 = +x, 2 = -z, 3 = -x
fn dir_vector(dir: i32) -> vec2f {
  let x = select(0.0, select(-1.0, 1.0, dir == 1), dir == 1 || dir == 3);
  let z = select(0.0, select(-1.0, 1.0, dir == 0), dir == 0 || dir == 2);
  return vec2f(x, z);
}

fn g(table: u32, i: i32) -> i32 {
  return graph[table + u32(i)];
}

fn s(table: u32, i: i32) -> i32 {
  return state[table + u32(i)];
}

fn set_s(table: u32, i: i32, value: i32) {
  state[table + u32(i)] = value;
}

fn input_slot(b: i32, item: i32) -> i32 {
  let start = g(p.g_slot_start, b);
  for (var i = 0; i < g(p.g_in_slot_count, b); i++) {
    if (s(p.s_slot_item, start + i) == item) {
      return start + i;
    }
  }
  return -1;
}

fn output_slot(b: i32, item: i32) -> i32 {
  let start = g(p.g_slot_start, b) + g(p.g_in_slot_count, b);
  for (var i = 0; i < g(p.g_out_slot_count, b); i++) {
    if (s(p.s_slot_item, start + i) == item) {
      return start + i;
    }
  }
  return -1;
}

fn has_inputs(b: i32, recipe: i32) -> bool {
  for (var i = 0; i < g(p.g_recipe_in_count, recipe); i++) {
    let stack = g(p.g_recipe_in_start, recipe) + i;
    if (s(p.s_slot_count, input_slot(b, g(p.g_stack_item, stack))) < g(p.g_stack_count, stack)) {
      return false;
    }
  }
  return true;
}

fn outputs_fit(b: i32, recipe: i32) -> bool {
  for (var i = 0; i < g(p.g_recipe_out_count, recipe); i++) {
    let stack = g(p.g_recipe_out_start, recipe) + i;
    let item = g(p.g_stack_item, stack);
    if (s(p.s_slot_count, output_slot(b, item)) + g(p.g_stack_count, stack) > g(p.g_stack_limit, item)) {
      return false;
    }
  }
  return true;
}

fn recipe_uses(recipe: i32, item: i32) -> bool {
  for (var i = 0; i < g(p.g_recipe_in_count, recipe); i++) {
    if (g(p.g_stack_item, g(p.g_recipe_in_start, recipe) + i) == item) {
      return true;
    }
  }
  return false;
}

// The pinned recipe, or the first of the building's recipes with its inputs and room for its outputs
fn start_recipe(b: i32, progress: i32) {
  var blocked = false;
  let pinned = s(p.s_pinned_recipe, b);
  var count = g(p.g_recipe_list_count, b);
  if (pinned >= 0) {
    count = 1;
  }
  for (var c = 0; c < count; c++) {
    var recipe = pinned;
    if (pinned < 0) {
      recipe = g(p.g_recipe_list, g(p.g_recipe_list_start, b) + c);
    }
    if (!has_inputs(b, recipe)) {
      continue;
    }
    if (!outputs_fit(b, recipe)) {
      blocked = true;
      continue;
    }
    for (var i = 0; i < g(p.g_recipe_in_count, recipe); i++) {
      let stack = g(p.g_recipe_in_start, recipe) + i;
      let slot = input_slot(b, g(p.g_stack_item, stack));
      set_s(p.s_slot_count, slot, s(p.s_slot_count, slot) - g(p.g_stack_count, stack));
    }
    set_s(p.s_active_recipe, b, recipe);
    set_s(p.s_last_recipe, b, recipe);
    set_s(p.s_progress, b, progress);
    return;
  }
  set_s(p.s_status, b, select(STATUS_IDLE, STATUS_BLOCKED, blocked));
}

fn craft(b: i32) {
  if (s(p.s_active_recipe, b) < 0) {
    start_recipe(b, 0);
  }
  let recipe = s(p.s_active_recipe, b);
  if (recipe >= 0) {
    let progress = s(p.s_progress, b) + p.tick_ms;
    set_s(p.s_progress, b, progress);
    let duration = g(p.g_recipe_duration, recipe);
    if (progress >= duration) {
      for (var i = 0; i < g(p.g_recipe_out_count, recipe); i++) {
        let stack = g(p.g_recipe_out_start, recipe) + i;
        let slot = output_slot(b, g(p.g_stack_item, stack));
        set_s(p.s_slot_count, slot, s(p.s_slot_count, slot) + g(p.g_stack_count, stack));
      }
      set_s(p.s_active_recipe, b, -1);
      set_s(p.s_progress, b, 0);
      start_recipe(b, progress - duration);
    }
  }
  // When nothing runs, start_recipe has set idle / blocked
  if (s(p.s_active_recipe, b) >= 0) {
    set_s(p.s_status, b, STATUS_WORKING);
  }
}

fn mine(b: i32) {
  let consume = g(p.g_miner_consume, b);
  let input = g(p.g_slot_start, b);
  let slot = input + g(p.g_in_slot_count, b);
  let yield_count = g(p.g_miner_yield, b);
  if (yield_count == 0) {
    set_s(p.s_status, b, STATUS_IDLE);
    return;
  }
  let period = g(p.g_miner_period, b);
  let progress = min(s(p.s_progress, b) + p.tick_ms, period);
  set_s(p.s_progress, b, progress);
  if (progress < period) {
    set_s(p.s_status, b, STATUS_WORKING);
  } else if (consume > 0 && s(p.s_slot_count, input) < consume) {
    set_s(p.s_status, b, STATUS_IDLE);
  } else if (s(p.s_slot_count, slot) + yield_count <= g(p.g_stack_limit, s(p.s_slot_item, slot))) {
    if (consume > 0) {
      set_s(p.s_slot_count, input, s(p.s_slot_count, input) - consume);
    }
    set_s(p.s_slot_count, slot, s(p.s_slot_count, slot) + yield_count);
    set_s(p.s_progress, b, 0);
    set_s(p.s_status, b, STATUS_WORKING);
  } else {
    set_s(p.s_status, b, STATUS_BLOCKED);
  }
}

// Every depot output link offers its item while the depot holds more than earlier links took
fn offer_from_depot(node: i32) {
  let out_start = g(p.g_out_link_start, node);
  for (var k = 0; k < g(p.g_out_link_count, node); k++) {
    let link = g(p.g_out_links, out_start + k);
    let item = g(p.g_link_item, link);
    set_s(p.s_offer, link, -1);
    set_s(p.s_offer_slot, link, -1);
    set_s(p.s_accepted, link, 0);
    if (item < 0) {
      continue;
    }
    var reserved = 0;
    for (var e = 0; e < k; e++) {
      if (g(p.g_link_item, g(p.g_out_links, out_start + e)) == item) {
        reserved++;
      }
    }
    if (s(p.s_depot, item) - reserved > 0) {
      set_s(p.s_offer, link, item);
    }
  }
}

// Machines advance; every source port offers one item on its link
@compute @workgroup_size(64)
fn produce(@builtin(global_invocation_id) id: vec3u) {
  let node = i32(id.x);
  if (node >= p.node_count) {
    return;
  }
  let out_start = g(p.g_out_link_start, node);
  let out_count = g(p.g_out_link_count, node);
  let kind = g(p.g_node_kind, node);
  if (kind == NODE_LINE) {
    if (out_count == 0) {
      return;
    }
    let link = g(p.g_out_links, out_start);
    let head = g(p.g_line_item_start, node) + s(p.s_line_head, node);
    var offer = -1;
    if (s(p.s_line_items, node) > 0 && s(p.s_item_pos, head) == 0) {
      offer = s(p.s_item_id, head);
    }
    set_s(p.s_offer, link, offer);
    set_s(p.s_accepted, link, 0);
    return;
  }
  if (kind == NODE_DEPOT) {
    offer_from_depot(node);
    return;
  }
  if (kind == NODE_DEPOT_DOOR) {
    return;
  }
  let b = node - p.line_count;
  if (kind == NODE_CRAFTER) {
    craft(b);
  } else if (kind == NODE_MINER) {
    mine(b);
  }

  // Offer from the slots that hold output: a crafter's / miner's output slots, any storage slot
  var first = g(p.g_slot_start, b);
  var slots = g(p.g_in_slot_count, b);
  if (kind != NODE_STORAGE) {
    first += slots;
    slots = g(p.g_out_slot_count, b);
  }
  let cursor = s(p.s_cursor, b);
  for (var k = 0; k < out_count; k++) {
    let link = g(p.g_out_links, out_start + k);
    set_s(p.s_offer, link, -1);
    set_s(p.s_offer_slot, link, -1);
    set_s(p.s_accepted, link, 0);
    for (var j = 0; j < slots; j++) {
      let slot = first + (cursor + k + j) % slots;
      if (s(p.s_slot_item, slot) < 0) {
        continue;
      }
      var reserved = 0;
      for (var e = 0; e < k; e++) {
        if (s(p.s_offer_slot, g(p.g_out_links, out_start + e)) == slot) {
          reserved++;
        }
      }
      if (s(p.s_slot_count, slot) - reserved <= 0) {
        continue;
      }
      set_s(p.s_offer, link, s(p.s_slot_item, slot));
      set_s(p.s_offer_slot, link, slot);
      break;
    }
  }
  set_s(p.s_cursor, b, cursor + 1);
}

fn take(node: i32, item: i32) -> bool {
  let kind = g(p.g_node_kind, node);
  if (kind == NODE_LINE) {
    let items = s(p.s_line_items, node);
    let capacity = g(p.g_line_capacity, node);
    let entry = g(p.g_line_length, node) - p.belt_spacing;
    if (items >= capacity) {
      return false;
    }
    let base = g(p.g_line_item_start, node);
    let head = s(p.s_line_head, node);
    if (items > 0 && s(p.s_item_pos, base + (head + items - 1) % capacity) + p.belt_spacing > entry) {
      return false;
    }
    let slot = base + (head + items) % capacity;
    set_s(p.s_item_pos, slot, entry);
    set_s(p.s_item_id, slot, item);
    set_s(p.s_line_items, node, items + 1);
    return true;
  }
  if (kind == NODE_DEPOT) {
    let count = s(p.s_depot, item);
    if (count >= p.depot_limit) {
      return false;
    }
    set_s(p.s_depot, item, count + 1);
    return true;
  }
  let b = node - p.line_count;
  if (kind == NODE_CRAFTER || kind == NODE_MINER) {
    let slot = input_slot(b, item);
    if (slot < 0 || s(p.s_slot_count, slot) >= g(p.g_stack_limit, item)) {
      return false;
    }
    var pinned = -1;
    if (kind == NODE_CRAFTER) {
      pinned = s(p.s_pinned_recipe, b);
    }
    if (pinned >= 0 && !recipe_uses(pinned, item)) {
      return false;
    }
    set_s(p.s_slot_count, slot, s(p.s_slot_count, slot) + 1);
    return true;
  }
  if (kind == NODE_STORAGE) {
    let start = g(p.g_slot_start, b);
    var free = -1;
    for (var i = 0; i < g(p.g_in_slot_count, b); i++) {
      let slot = start + i;
      if (s(p.s_slot_item, slot) == item && s(p.s_slot_count, slot) < g(p.g_stack_limit, item)) {
        set_s(p.s_slot_count, slot, s(p.s_slot_count, slot) + 1);
        return true;
      }
      if (free < 0 && s(p.s_slot_item, slot) < 0) {
        free = slot;
      }
    }
    if (free < 0) {
      return false;
    }
    set_s(p.s_slot_item, free, item);
    set_s(p.s_slot_count, free, 1);
    return true;
  }
  return false;
}

// Every node takes the offers on its input links, in port order, while it has room
@compute @workgroup_size(64)
fn accept(@builtin(global_invocation_id) id: vec3u) {
  let node = i32(id.x);
  if (node >= p.node_count) {
    return;
  }
  let start = g(p.g_in_link_start, node);
  for (var k = 0; k < g(p.g_in_link_count, node); k++) {
    let link = g(p.g_in_links, start + k);
    let item = s(p.s_offer, link);
    if (item >= 0 && take(node, item)) {
      set_s(p.s_accepted, link, 1);
    }
  }
}

// Every node removes what was taken from it; belts advance
@compute @workgroup_size(64)
fn commit(@builtin(global_invocation_id) id: vec3u) {
  if (id.x == 0u) {
    state[p.s_tick] += 1;
  }
  let node = i32(id.x);
  if (node >= p.node_count) {
    return;
  }
  let out_start = g(p.g_out_link_start, node);
  let out_count = g(p.g_out_link_count, node);
  let kind = g(p.g_node_kind, node);
  if (kind == NODE_LINE) {
    let capacity = g(p.g_line_capacity, node);
    if (out_count > 0 && s(p.s_accepted, g(p.g_out_links, out_start)) != 0) {
      set_s(p.s_line_head, node, (s(p.s_line_head, node) + 1) % capacity);
      set_s(p.s_line_items, node, s(p.s_line_items, node) - 1);
    }
    // Items move toward the head, never closer than one spacing to the item ahead
    let base = g(p.g_line_item_start, node);
    let head = s(p.s_line_head, node);
    var limit = 0;
    for (var i = 0; i < s(p.s_line_items, node); i++) {
      let slot = base + (head + i) % capacity;
      let pos = max(s(p.s_item_pos, slot) - p.belt_speed, limit);
      set_s(p.s_item_pos, slot, pos);
      limit = pos + p.belt_spacing;
    }
    return;
  }
  if (kind == NODE_DEPOT) {
    for (var k = 0; k < out_count; k++) {
      let link = g(p.g_out_links, out_start + k);
      if (s(p.s_accepted, link) != 0) {
        let item = g(p.g_link_item, link);
        set_s(p.s_depot, item, s(p.s_depot, item) - 1);
      }
    }
    return;
  }
  for (var k = 0; k < out_count; k++) {
    let link = g(p.g_out_links, out_start + k);
    if (s(p.s_accepted, link) == 0) {
      continue;
    }
    let slot = s(p.s_offer_slot, link);
    let count = s(p.s_slot_count, slot) - 1;
    set_s(p.s_slot_count, slot, count);
    if (kind == NODE_STORAGE && count == 0) {
      set_s(p.s_slot_item, slot, -1);
    }
  }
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
  let first = atomicAdd(&cargo_count[0], u32(items));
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

@compute @workgroup_size(1)
fn finish() {
  let count = min(atomicLoad(&cargo_count[0]), p.cargo_capacity);
  for (var d = 0u; d < p.draws; d++) {
    cargo_args[d * 5u + 1u] = count;
  }
}
