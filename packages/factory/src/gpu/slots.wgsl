// A building's slots: the input or output slot holding an item, and the slots that hold output.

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
