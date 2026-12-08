// Recipes: whether a building can start one, and starting it.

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
