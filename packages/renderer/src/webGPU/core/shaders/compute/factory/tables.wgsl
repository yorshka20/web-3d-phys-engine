// A factory simulation's tables as the GPU holds them (compute/factory/factoryLayout.ts): every
// graph table packed into one read-only buffer, every state table into one read-write buffer,
// each at the offset the params uniform names (p.g_<table>, p.s_<table>). The tick program's
// fragments (FactoryTickProgram) read and write the tables only through these.
//
// The tick is the GPU twin of the simulation's CPU reference tick and must give exactly its
// integers: each kernel reads only what earlier kernels wrote, a node writes only its own state
// and its own links' fields, so the result does not depend on how threads are scheduled.

@group(0) @binding(0) var<uniform> p: FactoryParams;
@group(0) @binding(1) var<storage, read> graph: array<i32>;
@group(0) @binding(2) var<storage, read_write> state: array<i32>;

fn g(table: u32, i: i32) -> i32 {
  return graph[table + u32(i)];
}

fn s(table: u32, i: i32) -> i32 {
  return state[table + u32(i)];
}

fn set_s(table: u32, i: i32, value: i32) {
  state[table + u32(i)] = value;
}
