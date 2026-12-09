// Copies the instances of a cull set that a view sees into each draw's range of the visible
// records, counting them into the draw's indirect arguments (instance count reset beforehand).
// A draw binds its range as the vertex buffer's offset: a nonzero first instance in indirect
// arguments needs an optional device feature

@compute @workgroup_size(64)
fn cull_instances(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if i >= cull_view.count {
    return;
  }
  let sphere = cull_spheres[i];
  let center = vec4f(sphere.xyz, 1.0);
  for (var p = 0u; p < 6u; p++) {
    if dot(cull_view.planes[p], center) < -sphere.w {
      return;
    }
  }
  let w = dot(cull_view.clip_w, center);
  if w > sphere.w && sphere.w * cull_view.pixel_scale < cull_view.min_pixels * w {
    return;
  }
  let draw = cull_draws[i];
  let slot = atomicAdd(&cull_args[draw * CULL_ARGS_WORDS + CULL_ARGS_INSTANCE_COUNT], 1u);
  let dst = (cull_ranges[draw * 2u] + slot) * CULL_RECORD_ROWS;
  let src = i * CULL_RECORD_ROWS;
  for (var r = 0u; r < CULL_RECORD_ROWS; r++) {
    cull_visible[dst + r] = cull_source[src + r];
  }
}
