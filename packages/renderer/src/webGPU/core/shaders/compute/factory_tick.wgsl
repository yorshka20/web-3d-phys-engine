// One fixed step of a factory simulation: grid-parallel power sums, then node-parallel in three
// kernels (produce, accept, commit), then the belt items and the pipes' fluid written as instance
// records (emit, finish). Needs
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
// Records written: [0] the cargo's, [1] the fluid's
@group(0) @binding(4) var<storage, read_write> counts: array<atomic<u32>>;
// drawIndexedIndirect arguments, five per draw: the instance count is written here, the rest
// by the draws' stage
@group(0) @binding(5) var<storage, read_write> cargo_args: array<u32>;
// MESH_INSTANCE records of the pipes' fluid: params.zw its tint
@group(0) @binding(6) var<storage, read_write> fluid: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> fluid_args: array<u32>;

const NODE_LINE = 0;
const NODE_CRAFTER = 1;
const NODE_MINER = 2;
const NODE_STORAGE = 3;
const NODE_DEPOT = 4;
const NODE_DEPOT_DOOR = 5;
const NODE_GENERATOR = 7;

const LINK_ANY = 0;
const LINK_SOLID = 1;

const STATUS_IDLE = 0;
const STATUS_WORKING = 1;
const STATUS_BLOCKED = 2;
const STATUS_UNPOWERED = 3;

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

// Every grid sums what its members give and what its working members draw. Dispatched over the
// nodes, of which there are never fewer than grids
@compute @workgroup_size(64)
fn power(@builtin(global_invocation_id) id: vec3u) {
  let grid = i32(id.x);
  if (grid >= p.grid_count) {
    return;
  }
  var supply = 0;
  var demand = 0;
  let start = g(p.g_grid_member_start, grid);
  for (var m = 0; m < g(p.g_grid_member_count, grid); m++) {
    let b = g(p.g_grid_members, start + m);
    supply += g(p.g_power_supply, b);
    let fuel = s(p.s_fuel, b);
    if (fuel >= 0) {
      supply += g(p.g_fuel_power, fuel);
    }
    if (s(p.s_status, b) == STATUS_WORKING) {
      demand += g(p.g_power_use, b);
    }
  }
  set_s(p.s_grid_supply, grid, supply);
  set_s(p.s_grid_demand, grid, demand);
}

// The time a powered building works this tick: all of it, or its grid's share when short
fn work_ms(b: i32) -> i32 {
  if (g(p.g_power_use, b) == 0) {
    return p.tick_ms;
  }
  let grid = g(p.g_grid_of, b);
  let supply = s(p.s_grid_supply, grid);
  let demand = s(p.s_grid_demand, grid);
  if (demand <= supply) {
    return p.tick_ms;
  }
  return (p.tick_ms * supply) / demand;
}

// Burns the current fuel out, then the first fuel it holds, while its grid draws power
fn burn(b: i32) {
  var fuel = s(p.s_fuel, b);
  if (fuel >= 0) {
    let progress = s(p.s_progress, b) + p.tick_ms;
    set_s(p.s_progress, b, progress);
    if (progress >= g(p.g_fuel_ms, fuel)) {
      fuel = -1;
      set_s(p.s_progress, b, 0);
    }
  }
  let grid = g(p.g_grid_of, b);
  if (fuel < 0 && grid >= 0 && s(p.s_grid_demand, grid) > 0) {
    for (var j = 0; j < g(p.g_fuel_count, b); j++) {
      let slot = g(p.g_slot_start, b) + j;
      let count = s(p.s_slot_count, slot);
      if (count == 0) {
        continue;
      }
      set_s(p.s_slot_count, slot, count - 1);
      fuel = g(p.g_fuel_start, b) + j;
      set_s(p.s_progress, b, 0);
      break;
    }
  }
  set_s(p.s_fuel, b, fuel);
  set_s(p.s_status, b, select(STATUS_IDLE, STATUS_WORKING, fuel >= 0));
}

fn craft(b: i32, ms: i32) {
  if (s(p.s_active_recipe, b) < 0) {
    start_recipe(b, 0);
  }
  let recipe = s(p.s_active_recipe, b);
  if (recipe >= 0) {
    let progress = s(p.s_progress, b) + ms;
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

fn mine(b: i32, ms: i32) {
  let consume = g(p.g_miner_consume, b);
  let input = g(p.g_slot_start, b);
  let slot = input + g(p.g_in_slot_count, b);
  let yield_count = g(p.g_miner_yield, b);
  if (yield_count == 0) {
    set_s(p.s_status, b, STATUS_IDLE);
    return;
  }
  let period = g(p.g_miner_period, b);
  let progress = min(s(p.s_progress, b) + ms, period);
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
    set_s(p.s_offer_count, link, 0);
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
      set_s(p.s_offer_count, link, 1);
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
    set_s(p.s_offer_count, link, select(0, 1, offer >= 0));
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
  let gated = kind == NODE_CRAFTER || kind == NODE_MINER;
  if (gated && g(p.g_power_use, b) > 0 && g(p.g_grid_of, b) < 0) {
    set_s(p.s_status, b, STATUS_UNPOWERED);
  } else if (kind == NODE_CRAFTER) {
    craft(b, work_ms(b));
  } else if (kind == NODE_MINER) {
    mine(b, work_ms(b));
  } else if (kind == NODE_GENERATOR) {
    burn(b);
  }

  // The transfer component comes due; it lasts until the building holds nothing for output
  let transfer = g(p.g_transfer_ms, b);
  if (transfer > 0 && s(p.s_transfer_timer, b) < transfer) {
    set_s(p.s_transfer_timer, b, s(p.s_transfer_timer, b) + p.tick_ms);
  }
  let sending = transfer > 0 && s(p.s_transfer_timer, b) >= transfer;
  let transfer_link = g(p.g_transfer_link, b);

  // Offer from the slots that hold output: a crafter's / miner's output slots, any storage slot.
  // A belt port offers only solids, a pipe port only fluids. A link into the depot takes a whole
  // stack; the transfer link offers only while sending.
  let first = output_slot_start(b);
  let slots = output_slot_count(b);
  let cursor = s(p.s_cursor, b);
  var sent = false;
  for (var k = 0; k < out_count; k++) {
    let link = g(p.g_out_links, out_start + k);
    let to_depot = g(p.g_link_dst_node, link) == p.depot_node;
    set_s(p.s_offer, link, -1);
    set_s(p.s_offer_count, link, 0);
    set_s(p.s_offer_slot, link, -1);
    set_s(p.s_accepted, link, 0);
    let transferring = link == transfer_link;
    if (transferring && !sending) {
      continue;
    }
    let phase = g(p.g_link_phase, link);
    let only = g(p.g_link_item, link);
    for (var j = 0; j < slots; j++) {
      let slot = first + (cursor + k + j) % slots;
      let item = s(p.s_slot_item, slot);
      if (item < 0 || (only >= 0 && item != only)) {
        continue;
      }
      if (phase != LINK_ANY && g(p.g_item_solid, item) != select(0, 1, phase == LINK_SOLID)) {
        continue;
      }
      var reserved = 0;
      for (var e = 0; e < k; e++) {
        let earlier = g(p.g_out_links, out_start + e);
        if (s(p.s_offer_slot, earlier) == slot) {
          reserved += s(p.s_offer_count, earlier);
        }
      }
      let free = s(p.s_slot_count, slot) - reserved;
      if (free <= 0) {
        continue;
      }
      set_s(p.s_offer, link, item);
      set_s(p.s_offer_count, link, select(1, free, to_depot));
      set_s(p.s_offer_slot, link, slot);
      if (transferring) {
        sent = true;
      }
      break;
    }
  }
  if (sending && !sent) {
    set_s(p.s_transfer_timer, b, 0);
  }
  set_s(p.s_cursor, b, cursor + 1);
}

// Takes up to `count` of `item` (more than one only into the depot); how many it took
fn take(node: i32, item: i32, count: i32) -> i32 {
  let kind = g(p.g_node_kind, node);
  if (kind == NODE_LINE) {
    let items = s(p.s_line_items, node);
    let capacity = g(p.g_line_capacity, node);
    let entry = g(p.g_line_length, node) - p.belt_spacing;
    if (items >= capacity) {
      return 0;
    }
    let base = g(p.g_line_item_start, node);
    let head = s(p.s_line_head, node);
    if (items > 0 && s(p.s_item_pos, base + (head + items - 1) % capacity) + p.belt_spacing > entry) {
      return 0;
    }
    let slot = base + (head + items) % capacity;
    set_s(p.s_item_pos, slot, entry);
    set_s(p.s_item_id, slot, item);
    set_s(p.s_line_items, node, items + 1);
    return 1;
  }
  if (kind == NODE_DEPOT) {
    let held = s(p.s_depot, item);
    let taken = min(count, p.depot_limit - held);
    if (taken <= 0) {
      return 0;
    }
    set_s(p.s_depot, item, held + taken);
    return taken;
  }
  let b = node - p.line_count;
  if (kind == NODE_CRAFTER || kind == NODE_MINER || kind == NODE_GENERATOR) {
    let slot = input_slot(b, item);
    if (slot < 0 || s(p.s_slot_count, slot) >= g(p.g_stack_limit, item)) {
      return 0;
    }
    var pinned = -1;
    if (kind == NODE_CRAFTER) {
      pinned = s(p.s_pinned_recipe, b);
    }
    if (pinned >= 0 && !recipe_uses(pinned, item)) {
      return 0;
    }
    set_s(p.s_slot_count, slot, s(p.s_slot_count, slot) + 1);
    return 1;
  }
  if (kind == NODE_STORAGE) {
    let start = g(p.g_slot_start, b);
    let slot_limit = g(p.g_slot_limit, b);
    let limit = select(g(p.g_stack_limit, item), slot_limit, slot_limit > 0);
    var free = -1;
    for (var i = 0; i < g(p.g_in_slot_count, b); i++) {
      let slot = start + i;
      if (s(p.s_slot_item, slot) == item && s(p.s_slot_count, slot) < limit) {
        set_s(p.s_slot_count, slot, s(p.s_slot_count, slot) + 1);
        return 1;
      }
      if (free < 0 && s(p.s_slot_item, slot) < 0) {
        free = slot;
      }
    }
    if (free < 0) {
      return 0;
    }
    set_s(p.s_slot_item, free, item);
    set_s(p.s_slot_count, free, 1);
    return 1;
  }
  return 0;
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
    if (item >= 0) {
      set_s(p.s_accepted, link, take(node, item, s(p.s_offer_count, link)));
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
      let pos = max(s(p.s_item_pos, slot) - g(p.g_line_speed, node), limit);
      set_s(p.s_item_pos, slot, pos);
      limit = pos + p.belt_spacing;
    }
    return;
  }
  if (kind == NODE_DEPOT) {
    for (var k = 0; k < out_count; k++) {
      let link = g(p.g_out_links, out_start + k);
      let item = g(p.g_link_item, link);
      if (item >= 0) {
        set_s(p.s_depot, item, s(p.s_depot, item) - s(p.s_accepted, link));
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
    let count = s(p.s_slot_count, slot) - s(p.s_accepted, link);
    set_s(p.s_slot_count, slot, count);
    if (kind == NODE_STORAGE && count == 0) {
      set_s(p.s_slot_item, slot, -1);
    }
  }
  // A transfer that emptied the building ends; the next period starts with this tick
  let b = node - p.line_count;
  let transfer_link = g(p.g_transfer_link, b);
  if (transfer_link >= 0 && s(p.s_accepted, transfer_link) > 0 && holds_no_output(b)) {
    set_s(p.s_transfer_timer, b, 0);
  }
}

// A building's slots that hold output: a crafter's / miner's output slots, every storage slot
fn output_slot_start(b: i32) -> i32 {
  let storage = g(p.g_node_kind, p.line_count + b) == NODE_STORAGE;
  return g(p.g_slot_start, b) + select(g(p.g_in_slot_count, b), 0, storage);
}

fn output_slot_count(b: i32) -> i32 {
  let storage = g(p.g_node_kind, p.line_count + b) == NODE_STORAGE;
  return select(g(p.g_out_slot_count, b), g(p.g_in_slot_count, b), storage);
}

fn holds_no_output(b: i32) -> bool {
  let first = output_slot_start(b);
  for (var j = 0; j < output_slot_count(b); j++) {
    if (s(p.s_slot_count, first + j) > 0) {
      return false;
    }
  }
  return true;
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
