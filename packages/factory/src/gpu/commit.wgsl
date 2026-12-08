// Phase 4 of a tick: every node removes what was taken from it; belts advance.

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
