// A factory simulation as the GPU ticks it (webGPU/renderer/compute/factory): the tables of a
// compiled factory graph and of its running state, by name. The lists below are the one source
// of the GPU layout: the packer, the WGSL offsets and the readback all derive from them.
//
// What the tables mean is the simulation's (a belt line is a run of belt cells stored tail to
// head, a link joins one output port to one input port, ...); the renderer only runs the tick
// over them, which is written to give exactly the integers the CPU reference tick gives.

/** Small tables may be bytes; every table is int32 on the GPU. */
export type FactoryTable = Int32Array | Uint8Array;

export const FACTORY_GRAPH_SCALARS = [
  'tickMs',
  'beltSpacing',
  'nodeCount',
  'lineCount',
  'linkCount',
  'depotNode',
  'depotLimit',
  'gridCount',
] as const;

export const FACTORY_GRAPH_TABLES = [
  'stackLimit',
  'itemSolid',
  'nodeKind',
  'cellXZ',
  'cellInDir',
  'cellOutDir',
  'lineCellStart',
  'lineCellCount',
  'lineCapacity',
  'lineLength',
  'lineItemStart',
  'lineSpeed',
  'linePipe',
  'slotStart',
  'inSlotCount',
  'outSlotCount',
  'slotLimit',
  'recipeListStart',
  'recipeListCount',
  'recipeList',
  'minerPeriod',
  'minerYield',
  'minerConsume',
  'transferMs',
  'transferLink',
  'fuelStart',
  'fuelCount',
  'fuelPower',
  'fuelMs',
  'gridOf',
  'gridMemberStart',
  'gridMemberCount',
  'gridMembers',
  'powerUse',
  'powerSupply',
  'recipeDuration',
  'recipeInStart',
  'recipeInCount',
  'recipeOutStart',
  'recipeOutCount',
  'stackItem',
  'stackCount',
  'outLinkStart',
  'outLinkCount',
  'outLinks',
  'inLinkStart',
  'inLinkCount',
  'inLinks',
  'linkItem',
  'linkPhase',
  'linkDstNode',
] as const;

export const FACTORY_STATE_TABLES = [
  'itemPos',
  'itemId',
  'lineHead',
  'lineItems',
  'slotItem',
  'slotCount',
  'depot',
  'activeRecipe',
  'progress',
  'pinnedRecipe',
  'lastRecipe',
  'status',
  'cursor',
  'fuel',
  'transferTimer',
  'gridSupply',
  'gridDemand',
  'offer',
  'offerCount',
  'offerSlot',
  'accepted',
] as const;

export type FactoryGraphTables = Record<(typeof FACTORY_GRAPH_SCALARS)[number], number> &
  Record<(typeof FACTORY_GRAPH_TABLES)[number], FactoryTable>;

export type FactoryStateTables = { tick: number } & Record<
  (typeof FACTORY_STATE_TABLES)[number],
  FactoryTable
>;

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
  // A new graph object (a recompile) replaces the GPU's tables; it comes with its state
  graph: FactoryGraphTables;
  // The state the GPU takes before this frame's ticks (the first frame, after an edit); unset,
  // the GPU's own state carries on
  state?: FactoryStateTables;
  // Fixed steps to run this frame
  ticks: number;
  cargo: FactoryCargo;
  fluid: FactoryFluid;
  // Asks for the GPU state as it stands before this frame's ticks: written into `into` when the
  // copy comes back, a frame or more later, then `done` is called with its tick
  readback?: { into: FactoryStateTables; done(tick: number): void };
}
