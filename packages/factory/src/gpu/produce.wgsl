// Phase 2 of a tick: machines advance; every source port offers what it can on its link.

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
