import {
  type Cell,
  type FactoryRules,
  FactoryState,
  FactoryWorld,
  forEachBeltItem,
  STATUS_BLOCKED,
} from '@factory/index';
import {
  FACTORY_STATE_TABLES,
  type FactoryJob,
  type InstanceStream,
} from '@renderer/frame/factory';
import { MESH_INSTANCE_FLOATS } from '@renderer/frame/types';
import { ServiceTokens } from '@renderer/webGPU/core/decorators/DIContainer';
import { FactoryStage } from '@renderer/webGPU/renderer/compute/factory/FactoryStage';
import { HeadlessCompute } from '@renderer/webGPU/renderer/compute/HeadlessCompute';
import { instanceStreamBuffers } from '@renderer/webGPU/renderer/instancing/instanceStream';
import { beforeAll, describe, expect, it } from 'vitest';

// The GPU tick (renderer compute/factory, run by its FactoryStage as the renderer runs it)
// against the simulation's CPU reference tick: the same layout run the same number of ticks must
// give the same integers in every state table, and the cargo records must place the belt items
// where the reference places them.

let compute: HeadlessCompute;

beforeAll(async () => {
  compute = await HeadlessCompute.create(() => [new FactoryStage()]);
});

// Machines whose ports sit on their back (inputs) and front (outputs) rows, flowing toward -z
const back = [0, 1, 2].map((x) => ({ cell: [x, 2] as const, dir: 2 as const }));
const front = [0, 1, 2].map((x) => ({ cell: [x, 0] as const, dir: 2 as const }));

const rules: FactoryRules = {
  buildings: new Map(
    [
      {
        id: 'miner',
        footprint: [3, 3] as const,
        inputs: [],
        outputs: front,
        role: { kind: 'miner' as const, periodMs: 700, yields: [{ item: 'ore', count: 1 }] },
      },
      {
        id: 'pump',
        footprint: [3, 3] as const,
        inputs: [],
        outputs: [],
        role: { kind: 'miner' as const, periodMs: 450, yields: [{ item: 'water', count: 3 }] },
      },
      {
        id: 'washer',
        footprint: [3, 3] as const,
        inputs: [],
        outputs: [],
        role: {
          kind: 'miner' as const,
          periodMs: 900,
          yields: [
            { item: 'ore', count: 1, consume: { item: 'water', count: 2 } },
            { item: 'clay', count: 2, consume: { item: 'water', count: 1 } },
          ],
        },
      },
      {
        id: 'loader',
        footprint: [3, 1] as const,
        inputs: [{ cell: [1, 0] as const, dir: 2 as const }],
        outputs: [],
        role: { kind: 'depot' as const },
      },
      {
        id: 'unloader',
        footprint: [3, 1] as const,
        inputs: [],
        outputs: [{ cell: [1, 0] as const, dir: 2 as const }],
        role: { kind: 'depot' as const },
      },
      {
        id: 'furnace',
        footprint: [3, 3] as const,
        inputs: back,
        outputs: front,
        role: { kind: 'crafter' as const, recipes: ['smelt', 'bake'] },
      },
      {
        id: 'press',
        footprint: [3, 3] as const,
        inputs: back,
        outputs: front,
        role: { kind: 'crafter' as const, recipes: ['press'] },
      },
      {
        id: 'chest',
        footprint: [3, 3] as const,
        inputs: back,
        outputs: front,
        role: { kind: 'storage' as const, slots: 2 },
      },
    ].map((b) => [b.id, b]),
  ),
  recipes: new Map(
    [
      { id: 'smelt', ore: 'ore', out: 'ingot', count: 1, ms: 1000 },
      { id: 'bake', ore: 'clay', out: 'brick', count: 1, ms: 1000 },
      { id: 'press', ore: 'ingot', out: 'plate', count: 2, ms: 1500 },
    ].map((r) => [
      r.id,
      {
        id: r.id,
        inputs: [{ item: r.ore, count: r.count }],
        outputs: [{ item: r.out, count: 1 }],
        durationMs: r.ms,
      },
    ]),
  ),
  items: new Map(
    [
      ...['ore', 'ingot', 'clay', 'brick', 'plate'].map((id) => ({
        id,
        stackLimit: 5,
        solid: true,
      })),
      { id: 'water', stackLimit: 8, solid: false },
    ].map((item) => [item.id, item]),
  ),
  belt: { msPerCell: 400 },
  depotLimit: 40,
};

const TICK_MS = 50;

const run = (from: Cell, to: Cell): Cell[] => {
  const path: Cell[] = [from];
  let { x, z } = from;
  while (x !== to.x) path.push({ x: (x += Math.sign(to.x - x)), z });
  while (z !== to.z) path.push({ x, z: (z += Math.sign(to.z - z)) });
  return path;
};

/**
 * A mine through a furnace and a press into a chest that feeds a second chest, along belts that
 * turn; a second mine filling a chest until it blocks; a closed belt loop; a pump and a washer
 * that consumes its water filling the depot to its limit, which unloaders empty onto belts into
 * a loader and a chest. Crafters that block, storage that both takes and gives, lines with
 * corners and a cycle, every kind of depot link.
 */
function layOut(world: FactoryWorld): { furnace: number; last: number; washer: number } {
  const { layout } = world;
  layout.place('miner', { x: 0, z: 30 }, 0);
  layout.placeBelt(run({ x: 1, z: 29 }, { x: 1, z: 23 }));
  const furnace = layout.place('furnace', { x: 0, z: 20 }, 0);
  layout.placeBelt(run({ x: 1, z: 19 }, { x: 5, z: 17 }), { start: 2, end: 2 });
  layout.placeBelt(run({ x: 5, z: 16 }, { x: 5, z: 13 }));
  layout.place('press', { x: 4, z: 10 }, 0);
  layout.placeBelt(run({ x: 5, z: 9 }, { x: 5, z: 7 }));
  layout.place('chest', { x: 4, z: 4 }, 0);
  layout.placeBelt(run({ x: 5, z: 3 }, { x: 5, z: 1 }));
  const last = layout.place('chest', { x: 4, z: -2 }, 0);

  layout.place('miner', { x: 10, z: 30 }, 0);
  layout.placeBelt(run({ x: 11, z: 29 }, { x: 11, z: 25 }));
  layout.place('chest', { x: 10, z: 22 }, 0);

  // A loop: four corners, no ends
  layout.placeBelt(
    [
      ...run({ x: 20, z: 0 }, { x: 23, z: 0 }),
      ...run({ x: 23, z: 1 }, { x: 23, z: 3 }),
      ...run({ x: 22, z: 3 }, { x: 20, z: 3 }),
      ...run({ x: 20, z: 2 }, { x: 20, z: 1 }),
    ],
    { start: 2, end: 2 },
  );

  layout.place('pump', { x: 30, z: 30 }, 0);
  const washer = layout.place('washer', { x: 40, z: 30 }, 0);
  layout.setMinedItem(washer, 'clay');
  const ore = layout.place('unloader', { x: 30, z: 10 }, 0);
  layout.setOutputItem(ore, 0, 'ore');
  layout.placeBelt(run({ x: 31, z: 9 }, { x: 31, z: 5 }));
  layout.place('loader', { x: 30, z: 4 }, 0);
  const clay = layout.place('unloader', { x: 40, z: 10 }, 0);
  layout.setOutputItem(clay, 0, 'clay');
  layout.placeBelt(run({ x: 41, z: 9 }, { x: 41, z: 6 }));
  layout.place('chest', { x: 40, z: 3 }, 0);
  return { furnace, last, washer };
}

/** A factory entity as FactoryStage sees it: the jobs its frames hand over. */
class GpuFactory {
  private static entities = 0;
  private readonly entityId = ++GpuFactory.entities;
  private readonly stream: InstanceStream;
  // The whole state the next job sends: the world's own, when the GPU copy must be replaced
  private send?: FactoryState;

  constructor(private readonly world: FactoryWorld) {
    this.stream = {
      key: `${this.entityId}:cargo`,
      entityId: this.entityId,
      capacity: 0,
      draws: 1,
    };
    this.upload();
  }

  /** The world's graph and state replace the GPU's on the next frame, as after an edit. */
  upload(): void {
    this.send = this.world.state;
  }

  tick(ticks: number): Promise<void> {
    return compute.run({ factories: [this.job(ticks)] });
  }

  /** The GPU state read back into a fresh state of the world's graph. */
  async state(): Promise<FactoryState> {
    const into = new FactoryState(this.world.graph);
    const job = this.job(0);
    const tick = new Promise<number>((done) => (job.readback = { into, done }));
    await compute.run({ factories: [job] });
    into.tick = await tick;
    return into;
  }

  async cargo(): Promise<Float32Array> {
    const buffers = instanceStreamBuffers(
      compute.service(ServiceTokens.BUFFER_MANAGER),
      this.stream,
    );
    const count = new Uint32Array(await compute.read(buffers.args))[1];
    return new Float32Array(await compute.read(buffers.records)).subarray(
      0,
      count * MESH_INSTANCE_FLOATS,
    );
  }

  private job(ticks: number): FactoryJob {
    this.stream.capacity = this.world.graph.itemPoolSize;
    const job: FactoryJob = {
      entityId: this.entityId,
      graph: this.world.graph,
      state: this.send,
      ticks,
      cargo: {
        stream: this.stream,
        iconCell: Int32Array.from(this.world.graph.items, (_, i) => 100 + i),
        height: 0.25,
      },
    };
    this.send = undefined;
    return job;
  }
}

function expectSameState(gpu: FactoryState, cpu: FactoryState): void {
  expect(gpu.tick).toBe(cpu.tick);
  for (const name of FACTORY_STATE_TABLES) {
    expect(Array.from(gpu[name]), name).toEqual(Array.from(cpu[name]));
  }
}

function newWorld(): FactoryWorld {
  return new FactoryWorld(rules, { tickMs: TICK_MS });
}

describe('factory GPU tick', () => {
  it('compiles a layout that exercises every node kind', () => {
    const world = newWorld();
    layOut(world);
    world.sync();
    expect(world.graph.lineCount).toBeGreaterThanOrEqual(6);
    expect(world.graph.buildings.length).toBe(13);
  });

  it('gives the CPU reference tick integer for integer', async () => {
    const cpu = newWorld();
    const gpuWorld = newWorld();
    const { last } = layOut(cpu);
    layOut(gpuWorld);
    cpu.sync();
    gpuWorld.sync();
    const gpu = new GpuFactory(gpuWorld);
    // Uneven batches, as frames hand them over; long enough for every machine to block
    for (const ticks of [1, 3, 0, 7, 40, 200, 600]) {
      for (let i = 0; i < ticks; i++) cpu.step();
      await gpu.tick(ticks);
      expectSameState(await gpu.state(), cpu.state);
    }
    // The run reached the end of the chain and filled up somewhere
    expect(cpu.contents(last).get('plate')).toBeGreaterThan(0);
    expect(cpu.state.status.some((status) => status === STATUS_BLOCKED)).toBe(true);
    expect(cpu.depotContents().get('ore')).toBe(rules.depotLimit);
    expect(cpu.depotContents().get('water')).toBeGreaterThan(0);
  });

  it('takes an edit through readback, sync and upload as the reference does', async () => {
    const cpu = newWorld();
    const mirror = newWorld();
    const { furnace, washer } = layOut(cpu);
    layOut(mirror);
    cpu.sync();
    mirror.sync();
    const gpu = new GpuFactory(mirror);
    for (let i = 0; i < 300; i++) cpu.step();
    await gpu.tick(300);

    // Read back into the mirror, edit both, carry the state over, continue
    const read = await gpu.state();
    for (const name of FACTORY_STATE_TABLES) mirror.state[name].set(read[name]);
    mirror.state.tick = read.tick;
    for (const world of [cpu, mirror]) {
      world.setRecipe(furnace, 'bake');
      world.layout.remove({ x: 5, z: 8 });
      world.layout.setMinedItem(washer, 'ore');
      world.sync();
    }
    gpu.upload();
    for (let i = 0; i < 300; i++) cpu.step();
    await gpu.tick(300);
    expectSameState(await gpu.state(), cpu.state);
  });

  it('writes a cargo record where the reference places each belt item', async () => {
    const world = newWorld();
    layOut(world);
    world.sync();
    for (let i = 0; i < 250; i++) world.step();
    const gpu = new GpuFactory(world);
    await gpu.tick(0);
    const records = await gpu.cargo();

    const expected: string[] = [];
    forEachBeltItem(world.graph, world.state, (x, z, dirX, dirZ, item) => {
      expected.push(key(x, 0.25, z, dirX, dirZ, 100 + item));
    });
    const actual: string[] = [];
    for (let o = 0; o < records.length; o += MESH_INSTANCE_FLOATS) {
      const r = records.subarray(o, o + MESH_INSTANCE_FLOATS);
      // rows [dz, 0, dx, x], [0, 1, 0, y], [-dx, 0, dz, z], params [cell, ...]
      actual.push(key(r[3], r[7], r[11], r[2], r[0], r[12]));
    }
    expect(expected.length).toBeGreaterThan(10);
    expect(actual.sort()).toEqual(expected.sort());
  });
});

function key(...values: number[]): string {
  return values.map((v) => (Math.abs(v) < 5e-5 ? 0 : v).toFixed(4)).join(',');
}
