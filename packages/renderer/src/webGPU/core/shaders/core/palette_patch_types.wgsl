// Joint palette entries recomputed from simulated world matrices (clothLayout packs them)

struct PalettePatchStep {
  count: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
}

struct PalettePatch {
  particle: u32,
  joint: u32,
  _pad0: u32,
  _pad1: u32,
  inverse_bind: mat4x4f,
}
