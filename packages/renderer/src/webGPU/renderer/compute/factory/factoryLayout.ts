import {
  FACTORY_REQUIRED_GRAPH_TABLES,
  FACTORY_REQUIRED_SCALARS,
  FACTORY_REQUIRED_STATE_TABLES,
  type FactoryCargo,
  type FactoryFluid,
  type FactoryStateSet,
  type FactoryTable,
  type FactoryTableSet,
  type FactoryTickProgram,
} from '../../../../frame/factory';

// The GPU form of a factory under its tick program (shaders/compute/factory/tables.wgsl): every
// graph table packed into one read-only int32 buffer, every state table into one read-write
// int32 buffer, and a uniform of the scalars and each table's offset. The uniform's WGSL struct
// is generated from the same field list the packer writes, so the two cannot disagree.

export const FACTORY_WORKGROUP = 64;

/**
 * The tables the graph buffer holds beyond the program's: the cargo's atlas cell per item, a
 * fluid's tint per item.
 */
const EXTRA_GRAPH_TABLES = ['iconCell', 'fluidTint'] as const;
/** The state's tick counter, one int after the tables. */
const TICK = 'tick';

interface ParamField {
  readonly name: string;
  readonly type: 'i32' | 'u32' | 'f32';
}

/** The emit kernel's own params, after the program's scalars. */
const EMIT_PARAMS: readonly ParamField[] = [
  { name: 'draws', type: 'u32' },
  { name: 'cargoCapacity', type: 'u32' },
  { name: 'cargoHeight', type: 'f32' },
  { name: 'fluidDraws', type: 'u32' },
  { name: 'fluidCapacity', type: 'u32' },
  { name: 'fluidHeight', type: 'f32' },
  { name: 'fluidRadius', type: 'f32' },
  { name: 'fluidScale', type: 'f32' },
];

export type TableOffsets = Readonly<Record<string, number>>;

export interface PackedTables {
  readonly data: Int32Array;
  readonly offsets: TableOffsets;
}

function graphField(table: string): string {
  return `g_${table}`;
}

function stateField(table: string): string {
  return `s_${table}`;
}

function snake(name: string): string {
  return name.replace(/([a-z0-9])([A-Z]+)/g, '$1_$2').toLowerCase();
}

function table(set: FactoryTableSet, name: string): FactoryTable {
  const value = (set as Record<string, unknown>)[name];
  if (!(value instanceof Int32Array || value instanceof Uint8Array)) {
    throw new Error(`factory: no table ${name}`);
  }
  return value;
}

export function factoryScalar(set: FactoryTableSet, name: string): number {
  const value = (set as Record<string, unknown>)[name];
  if (typeof value !== 'number') throw new Error(`factory: no scalar ${name}`);
  return value;
}

function pack(tables: readonly (readonly [string, FactoryTable])[], extra = 0): PackedTables {
  const offsets: Record<string, number> = {};
  let size = 0;
  for (const [name, values] of tables) {
    offsets[name] = size;
    size += values.length;
  }
  // A zero-sized storage binding is not allowed; an empty factory still binds its buffers
  const data = new Int32Array(Math.max(1, size + extra));
  for (const [name, values] of tables) data.set(values, offsets[name]);
  return { data, offsets };
}

/** One tick program's GPU layout: its params uniform, and its tables packed and unpacked. */
export class FactoryProgramLayout {
  private readonly fields: readonly ParamField[];
  /** Bytes of the params uniform: four per field, rounded up to the uniform's 16-byte size rule. */
  readonly paramsBytes: number;

  constructor(readonly program: FactoryTickProgram) {
    const missing = [
      ...FACTORY_REQUIRED_SCALARS.filter((name) => !program.graphScalars.includes(name)),
      ...FACTORY_REQUIRED_GRAPH_TABLES.filter((name) => !program.graphTables.includes(name)),
      ...FACTORY_REQUIRED_STATE_TABLES.filter((name) => !program.stateTables.includes(name)),
    ];
    if (missing.length > 0) {
      throw new Error(`factory program ${program.id} lacks ${missing.join(', ')}`);
    }
    this.fields = [
      ...program.graphScalars.map((name) => ({ name, type: 'i32' as const })),
      ...EMIT_PARAMS,
      ...[...program.graphTables, ...EXTRA_GRAPH_TABLES].map((name) => ({
        name: graphField(name),
        type: 'u32' as const,
      })),
      ...[...program.stateTables, TICK].map((name) => ({
        name: stateField(name),
        type: 'u32' as const,
      })),
    ];
    this.paramsBytes = Math.ceil((this.fields.length * 4) / 16) * 16;
  }

  /** The params uniform's struct. */
  paramsWgsl(): string {
    const fields = this.fields.map(({ name, type }) => `  ${snake(name)}: ${type},`).join('\n');
    return `// Generated from the factory program ${this.program.id}'s tables.\nstruct FactoryParams {\n${fields}\n}\n`;
  }

  packGraph(
    graph: FactoryTableSet,
    cargo: Pick<FactoryCargo, 'iconCell'>,
    fluid: Pick<FactoryFluid, 'tint'>,
  ): PackedTables {
    return pack([
      ...this.program.graphTables.map((name) => [name, table(graph, name)] as const),
      ['iconCell', cargo.iconCell] as const,
      ['fluidTint', fluid.tint] as const,
    ]);
  }

  packState(state: FactoryStateSet): PackedTables {
    const packed = pack(
      this.program.stateTables.map((name) => [name, table(state, name)] as const),
      1,
    );
    const tick = packed.data.length - 1;
    packed.data[tick] = state.tick;
    return { data: packed.data, offsets: { ...packed.offsets, [TICK]: tick } };
  }

  /** Writes a read-back state buffer into `into`'s tables; its tick. */
  unpackState(data: Int32Array, offsets: TableOffsets, into: FactoryStateSet): number {
    for (const name of this.program.stateTables) {
      const values = table(into, name);
      values.set(data.subarray(offsets[name], offsets[name] + values.length));
    }
    return data[offsets[TICK]];
  }

  packParams(
    out: ArrayBuffer,
    graph: FactoryTableSet,
    graphOffsets: TableOffsets,
    stateOffsets: TableOffsets,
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
    for (const name of this.program.graphScalars) values[name] = factoryScalar(graph, name);
    for (const [name, offset] of Object.entries(graphOffsets)) values[graphField(name)] = offset;
    for (const [name, offset] of Object.entries(stateOffsets)) values[stateField(name)] = offset;
    const view = new DataView(out);
    this.fields.forEach(({ name, type }, i) => {
      const value = values[name];
      if (value === undefined) throw new Error(`factory params: no value for ${name}`);
      if (type === 'f32') view.setFloat32(i * 4, value, true);
      else if (type === 'u32') view.setUint32(i * 4, value, true);
      else view.setInt32(i * 4, value, true);
    });
  }
}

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
