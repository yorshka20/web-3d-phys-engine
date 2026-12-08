import {
  FACTORY_GRAPH_SCALARS,
  FACTORY_GRAPH_TABLES,
  FACTORY_STATE_TABLES,
  type FactoryCargo,
  type FactoryFluid,
  type FactoryGraphTables,
  type FactoryStateTables,
  type FactoryTable,
} from '../../../../frame/factory';

// The GPU form of a factory (shaders/compute/factory_tick.wgsl): every graph table packed into
// one read-only int32 buffer, every state table into one read-write int32 buffer, and a uniform
// of the scalars and each table's offset. The uniform's WGSL struct is generated from the same
// field list the packer writes, so the two cannot disagree.

export const FACTORY_WORKGROUP = 64;

/**
 * The tables the graph buffer holds beyond the graph's own: the cargo's atlas cell per item, a
 * fluid's tint per item.
 */
const EXTRA_GRAPH_TABLES = ['iconCell', 'fluidTint'] as const;
/** The state's tick counter, one int after the tables. */
const TICK = 'tick';

type GraphTable = (typeof FACTORY_GRAPH_TABLES)[number] | (typeof EXTRA_GRAPH_TABLES)[number];
type StateTable = (typeof FACTORY_STATE_TABLES)[number] | typeof TICK;

interface ParamField {
  readonly name: string;
  readonly type: 'i32' | 'u32' | 'f32';
}

const PARAM_FIELDS: readonly ParamField[] = [
  ...FACTORY_GRAPH_SCALARS.map((name) => ({ name, type: 'i32' as const })),
  { name: 'draws', type: 'u32' },
  { name: 'cargoCapacity', type: 'u32' },
  { name: 'cargoHeight', type: 'f32' },
  { name: 'fluidDraws', type: 'u32' },
  { name: 'fluidCapacity', type: 'u32' },
  { name: 'fluidHeight', type: 'f32' },
  { name: 'fluidRadius', type: 'f32' },
  { name: 'fluidScale', type: 'f32' },
  ...[...FACTORY_GRAPH_TABLES, ...EXTRA_GRAPH_TABLES].map((name) => ({
    name: graphField(name),
    type: 'u32' as const,
  })),
  ...[...FACTORY_STATE_TABLES, TICK].map((name) => ({
    name: stateField(name),
    type: 'u32' as const,
  })),
];

/** Bytes of the params uniform: four per field, rounded up to the uniform's 16-byte size rule. */
export const FACTORY_PARAMS_BYTES = Math.ceil((PARAM_FIELDS.length * 4) / 16) * 16;

function graphField(table: string): string {
  return `g_${table}`;
}

function stateField(table: string): string {
  return `s_${table}`;
}

function snake(name: string): string {
  return name.replace(/([a-z0-9])([A-Z]+)/g, '$1_$2').toLowerCase();
}

/** generated/factory_params.wgsl: the params uniform's struct. */
export function factoryParamsWgsl(): string {
  const fields = PARAM_FIELDS.map(({ name, type }) => `  ${snake(name)}: ${type},`).join('\n');
  return `// Generated from compute/factory/factoryLayout.ts PARAM_FIELDS.\nstruct FactoryParams {\n${fields}\n}\n`;
}

export function factoryGeneratedFragment(path: string): string | undefined {
  return path === 'generated/factory_params.wgsl' ? factoryParamsWgsl() : undefined;
}

export type TableOffsets<Name extends string> = Readonly<Record<Name, number>>;

export interface PackedTables<Name extends string> {
  readonly data: Int32Array;
  readonly offsets: TableOffsets<Name>;
}

function pack<Name extends string>(
  tables: readonly (readonly [Name, ArrayLike<number> & FactoryTable])[],
  extra = 0,
): PackedTables<Name> {
  const offsets = {} as Record<Name, number>;
  let size = 0;
  for (const [name, table] of tables) {
    offsets[name] = size;
    size += table.length;
  }
  // A zero-sized storage binding is not allowed; an empty factory still binds its buffers
  const data = new Int32Array(Math.max(1, size + extra));
  for (const [name, table] of tables) data.set(table, offsets[name]);
  return { data, offsets };
}

export function packFactoryGraph(
  graph: FactoryGraphTables,
  cargo: Pick<FactoryCargo, 'iconCell'>,
  fluid: Pick<FactoryFluid, 'tint'>,
): PackedTables<GraphTable> {
  return pack<GraphTable>([
    ...FACTORY_GRAPH_TABLES.map((name) => [name, graph[name]] as const),
    ['iconCell', cargo.iconCell] as const,
    ['fluidTint', fluid.tint] as const,
  ]);
}

export function packFactoryState(state: FactoryStateTables): PackedTables<StateTable> {
  const packed = pack<(typeof FACTORY_STATE_TABLES)[number]>(
    FACTORY_STATE_TABLES.map((name) => [name, state[name]] as const),
    1,
  );
  const tick = packed.data.length - 1;
  packed.data[tick] = state.tick;
  return { data: packed.data, offsets: { ...packed.offsets, [TICK]: tick } };
}

/** Writes a read-back state buffer into `into`'s tables; its tick. */
export type FactoryStateOffsets = TableOffsets<StateTable>;

export function unpackFactoryState(
  data: Int32Array,
  offsets: FactoryStateOffsets,
  into: FactoryStateTables,
): number {
  for (const name of FACTORY_STATE_TABLES) {
    const table = into[name];
    table.set(data.subarray(offsets[name], offsets[name] + table.length));
  }
  return data[offsets[TICK]];
}

export function packFactoryParams(
  out: ArrayBuffer,
  graph: FactoryGraphTables,
  graphOffsets: TableOffsets<string>,
  stateOffsets: TableOffsets<string>,
  cargo: Pick<FactoryCargo, 'height'> & { draws: number; capacity: number },
  fluid: Pick<FactoryFluid, 'height' | 'radius' | 'scale'> & { draws: number; capacity: number },
): void {
  const values: Record<string, number> = {
    draws: cargo.draws,
    cargoCapacity: cargo.capacity,
    cargoHeight: cargo.height,
    fluidDraws: fluid.draws,
    fluidCapacity: fluid.capacity,
    fluidHeight: fluid.height,
    fluidRadius: fluid.radius,
    fluidScale: fluid.scale,
  };
  for (const name of FACTORY_GRAPH_SCALARS) values[name] = graph[name];
  for (const [name, offset] of Object.entries(graphOffsets)) values[graphField(name)] = offset;
  for (const [name, offset] of Object.entries(stateOffsets)) values[stateField(name)] = offset;
  const view = new DataView(out);
  PARAM_FIELDS.forEach(({ name, type }, i) => {
    const value = values[name];
    if (value === undefined) throw new Error(`factory params: no value for ${name}`);
    if (type === 'f32') view.setFloat32(i * 4, value, true);
    else if (type === 'u32') view.setUint32(i * 4, value, true);
    else view.setInt32(i * 4, value, true);
  });
}

/** The kernels of one tick, in order: one thread per grid (power), then per node. */
export const FACTORY_TICK_PHASES = ['power', 'produce', 'accept', 'commit'] as const;
/**
 * After the ticks: the belt items into the cargo stream and the pipes' fluid into the fluid
 * stream, one thread per line, then their counts into the draws.
 */
export const FACTORY_EMIT = 'emit';
export const FACTORY_FINISH = 'finish';

/** The bindings of the factory kernels' one group. */
export const FACTORY_BINDINGS = [
  'uniform', // params
  'read-only-storage', // graph
  'storage', // state
  'storage', // cargo records
  'storage', // counts: cargo records, fluid records
  'storage', // cargo indirect draws
  'storage', // fluid records
  'storage', // fluid indirect draws
] as const;

export function factoryWorkgroups(count: number): number {
  return Math.max(1, Math.ceil(count / FACTORY_WORKGROUP));
}
