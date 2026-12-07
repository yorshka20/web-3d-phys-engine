// Writes simulated joints into a skin's palette: world matrix times the joint's inverse bind

@compute @workgroup_size(64)
fn patch_palette(@builtin(global_invocation_id) id: vec3u) {
  if id.x >= patch_step.count {
    return;
  }
  let entry = patches[id.x];
  palette[entry.joint] = simulated_world[entry.particle] * entry.inverse_bind;
}
