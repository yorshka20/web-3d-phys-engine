// What crafters and miners do with the time a tick gives them.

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
