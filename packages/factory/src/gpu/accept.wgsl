// Phase 3 of a tick: every node takes what is offered to it.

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
