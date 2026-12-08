// Power: the grids' sums, the share of a tick a short grid gives, generators burning fuel.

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
