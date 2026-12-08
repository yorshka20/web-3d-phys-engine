// A factory simulation as the GPU ticks it (webGPU/renderer/compute/factory): a compiled graph's
// tables and its running state's, packed by the names its tick program lists. What the tables
// mean is the simulation's; the renderer runs the program over them and draws the belt items.

/** Small tables may be bytes; every table is int32 on the GPU. */
export type FactoryTable = Int32Array | Uint8Array;

/**
 * A compiled graph, or a running state: its scalars and tables by the program's names
 * (`FactoryTickProgram`), and a state its `tick`. The object's identity is its version.
 */
export type FactoryTableSet = object;
export type FactoryStateSet = FactoryTableSet & { tick: number };

/**
 * The simulation's tick as GPU kernels, supplied by the simulation (the renderer runs it, and
 * knows nothing of what the tables mean). Its fragments are composed after the renderer's
 * shaders/compute/factory/tables.wgsl, whose `p` holds every scalar by its snake_case name and
 * every table's offset as `g_<table>` / `s_<table>` (and `s_tick`), and whose `g(table, i)`,
 * `s(table, i)` and `set_s(table, i, value)` read and write them.
 */
export interface FactoryTickProgram {
  /** The shader module's id */
  readonly id: string;
  /** WGSL fragments by file name, composed in this order */
  readonly fragments: ReadonlyMap<string, string>;
  /** The entry points of one tick, dispatched in this order, one thread per node each */
  readonly kernels: readonly string[];
  readonly graphScalars: readonly string[];
  readonly graphTables: readonly string[];
  /** Every table of the state: what the GPU holds and a readback writes */
  readonly stateTables: readonly string[];
}

/**
 * What every program's tables include: the node count its kernels are dispatched over, and what
 * the renderer's emit kernel reads (the belt items and fluid as instance records) — a belt line
 * is a run of cells stored tail to head, its items a ring buffer of positions toward its head,
 * and the lines are the first nodes.
 */
export const FACTORY_REQUIRED_SCALARS = ['nodeCount', 'lineCount'] as const;
export const FACTORY_REQUIRED_GRAPH_TABLES = [
  'cellXZ',
  'cellInDir',
  'cellOutDir',
  'lineCellStart',
  'lineCellCount',
  'lineCapacity',
  'lineLength',
  'lineItemStart',
  'linePipe',
] as const;
export const FACTORY_REQUIRED_STATE_TABLES = [
  'itemPos',
  'itemId',
  'lineHead',
  'lineItems',
] as const;

// Records a compute stage writes into an instance buffer, counted on the GPU: the instance
// batches that name it draw indirectly, one indirect draw each
export interface InstanceStream {
  // Identity of the stream's buffers, held by its entity
  key: string;
  entityId: number;
  // Records the buffer holds
  capacity: number;
  // The batches reading it, each with its own indirect draw (`InstanceBatch.records.draw`)
  draws: number;
}

// The belt items, drawn as instance records the tick writes
export interface FactoryCargo {
  stream: InstanceStream;
  // Per item index: its cell in the batches' atlas
  iconCell: Int32Array;
  // Height of the cargo model's origin over the belt
  height: number;
}

// The fluid in the pipes, drawn as instance records the tick writes: every pipe cell holding a
// unit is filled, one record per tube of the cell (a corner has two)
export interface FactoryFluid {
  stream: InstanceStream;
  // Per item index, two ints: its tint as MESH_INSTANCE params.zw (encodeInstanceEmission), the
  // second the bits of its float
  tint: Int32Array;
  // Height of the tubes' axis over the ground
  height: number;
  // The fluid tube's radius: how far a corner's half tubes reach past the cell's centre
  radius: number;
  // How much the tube's mesh is shrunk across its axis
  scale: number;
}

export interface FactoryJob {
  // The factory entity's numeric id: its removal releases the GPU copy
  entityId: number;
  program: FactoryTickProgram;
  // A new graph object (a recompile) replaces the GPU's tables; it comes with its state
  graph: FactoryTableSet;
  // The state the GPU takes before this frame's ticks (the first frame, after an edit); unset,
  // the GPU's own state carries on
  state?: FactoryStateSet;
  // Fixed steps to run this frame
  ticks: number;
  cargo: FactoryCargo;
  fluid: FactoryFluid;
  // Asks for the GPU state as it stands before this frame's ticks: written into `into` when the
  // copy comes back, a frame or more later, then `done` is called with its tick
  readback?: { into: FactoryStateSet; done(tick: number): void };
}
