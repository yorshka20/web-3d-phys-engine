import {
  type Cell,
  DIR_X,
  DIR_Z,
  type FactoryRules,
  FactoryState,
  type RecipeDef,
  FactoryWorld,
  forEachBeltItem,
  forEachFluidCell,
  STATUS_BLOCKED,
  STATUS_UNPOWERED,
} from '@factory/index';
import { FACTORY_STATE_TABLES, factoryTickProgram } from '@factory/gpu/program';
import type { FactoryJob, InstanceStream } from '@renderer/frame/factory';
import { MESH_INSTANCE_FLOATS } from '@renderer/frame/types';
import { ServiceTokens } from '@renderer/webGPU/core/decorators/DIContainer';
import { FactoryStage } from '@renderer/webGPU/renderer/compute/factory/FactoryStage';
import { HeadlessCompute } from '@renderer/webGPU/renderer/compute/HeadlessCompute';
import { instanceStreamBuffers } from '@renderer/webGPU/renderer/instancing/instanceStream';
import { beforeAll, describe, expect, it } from 'vitest';
import { pipeSegments } from '../factoryInstances';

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
const pipe = (x: number, z: number) => ({ cell: [x, z] as const, dir: 2 as const, pipe: true });

const rules: FactoryRules = {
  buildings: new Map(
    [
      {
        id: 'miner',
        footprint: [3, 3] as const,
        inputs: [],
        outputs: front,
        role: { kind: 'miner' as const, periodMs: 700, yields: [{ item: 'ore', count: 1 }] },
        // Belt ports and a transfer: what the belts leave goes into the depot every 1.5 s
        transfer: { periodMs: 1500 },
      },
      {
        id: 'pump',
        footprint: [3, 3] as const,
        inputs: [],
        outputs: [],
        role: { kind: 'miner' as const, periodMs: 450, yields: [{ item: 'water', count: 3 }] },
        transfer: { periodMs: 450 },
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
        transfer: { periodMs: 2000 },
      },
      {
        id: 'smelter',
        footprint: [3, 3] as const,
        inputs: back,
        outputs: front,
        role: { kind: 'crafter' as const, recipes: ['smelt'] },
        power: { use: 12 },
      },
      {
        id: 'boiler',
        footprint: [3, 3] as const,
        inputs: back,
        outputs: [],
        role: {
          kind: 'generator' as const,
          fuels: [
            { item: 'clay', power: 7, burnMs: 1300 },
            { item: 'ore', power: 5, burnMs: 900 },
          ],
        },
      },
      {
        id: 'core',
        footprint: [3, 3] as const,
        inputs: [],
        outputs: [],
        role: { kind: 'depot' as const },
        power: { supply: 3 },
      },
      {
        id: 'pole',
        footprint: [1, 1] as const,
        inputs: [],
        outputs: [],
        pole: { reach: 8, cover: [2, 2] as const },
      },
      {
        id: 'relay',
        footprint: [1, 1] as const,
        inputs: [],
        outputs: [],
        pole: { reach: 20 },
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
      {
        id: 'box',
        footprint: [3, 3] as const,
        inputs: back,
        outputs: [],
        role: { kind: 'storage' as const, slots: 2 },
        transfer: { periodMs: 1300 },
      },
      {
        id: 'well',
        footprint: [3, 3] as const,
        inputs: [],
        outputs: [pipe(1, 0)],
        role: { kind: 'miner' as const, periodMs: 300, yields: [{ item: 'water', count: 1 }] },
        transfer: { periodMs: 1100 },
      },
      {
        id: 'tank',
        footprint: [3, 3] as const,
        inputs: [pipe(1, 2)],
        outputs: [pipe(1, 0)],
        role: { kind: 'storage' as const, slots: 1, slotLimit: 6 },
      },
      {
        // Ore in on the middle belt port, water on the right pipe; clay and sewage out the same way
        id: 'mixer',
        footprint: [3, 3] as const,
        inputs: [back[1], pipe(2, 2)],
        outputs: [front[1], pipe(2, 0)],
        role: { kind: 'crafter' as const, recipes: ['wash'] },
      },
    ].map((b) => [b.id, b]),
  ),
  recipes: new Map<string, RecipeDef>(
    [
      { id: 'smelt', ore: 'ore', out: 'ingot', count: 1, ms: 1000 },
      { id: 'bake', ore: 'clay', out: 'brick', count: 1, ms: 1000 },
      { id: 'press', ore: 'ingot', out: 'plate', count: 2, ms: 1500 },
    ]
      .map((r): [string, RecipeDef] => [
        r.id,
        {
          id: r.id,
          inputs: [{ item: r.ore, count: r.count }],
          outputs: [{ item: r.out, count: 1 }],
          durationMs: r.ms,
        },
      ])
      .concat([
        [
          'wash',
          {
            id: 'wash',
            inputs: [
              { item: 'ore', count: 1 },
              { item: 'water', count: 2 },
            ],
            outputs: [
              { item: 'clay', count: 1 },
              { item: 'sewage', count: 1 },
            ],
            durationMs: 600,
          },
        ],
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
      { id: 'sewage', stackLimit: 8, solid: false },
    ].map((item) => [item.id, item]),
  ),
  belt: { msPerCell: 400 },
  pipe: { msPerCell: 200 },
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
 * turn; a second mine filling a chest until it blocks and sending the rest into the depot; a
 * closed belt loop; a pump and a washer that consumes its water filling the depot to its limit,
 * which unloaders empty onto belts into a loader and a storage box that sends it all back; a well
 * piping water through a tank into a mixer that sends clay down a belt and sewage down a pipe
 * into a tank that fills, the well transferring what the pipe leaves. Crafters
 * that block, storage that both takes and gives, lines with corners and a cycle, every kind of
 * depot link.
 */
function layOut(world: FactoryWorld): {
  furnace: number;
  last: number;
  washer: number;
  sewer: number;
} {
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
  layout.place('box', { x: 40, z: 3 }, 0);

  // A grid short of power: a core and a boiler (fed clay from the depot) behind a relay run two
  // smelters between the depot's doors; a third smelter outside every grid
  const feed = (x: number, z: number, item: string) => {
    const door = layout.place('unloader', { x, z: z + 4 }, 0);
    layout.setOutputItem(door, 0, item);
    layout.placeBelt([{ x: x + 1, z: z + 3 }], { start: 2, end: 2 });
  };
  const smelt = (x: number) => {
    feed(x, 0, 'ore');
    layout.place('smelter', { x, z: 0 }, 0);
    layout.placeBelt([{ x: x + 1, z: -1 }], { start: 2, end: 2 });
    layout.place('loader', { x, z: -2 }, 0);
  };
  smelt(60);
  smelt(64);
  feed(68, 0, 'clay');
  layout.place('boiler', { x: 68, z: 0 }, 0);
  layout.place('pole', { x: 63, z: -2 }, 0);
  layout.place('pole', { x: 67, z: -2 }, 0);
  layout.place('relay', { x: 80, z: -2 }, 0);
  layout.place('pole', { x: 95, z: -2 }, 0);
  layout.place('core', { x: 96, z: -1 }, 0);
  feed(110, 0, 'ore');
  layout.place('smelter', { x: 110, z: 0 }, 0);

  layout.place('well', { x: 134, z: 12 }, 0);
  layout.placeBelt(run({ x: 135, z: 11 }, { x: 135, z: 9 }), {}, 'pipe');
  layout.place('tank', { x: 134, z: 6 }, 0);
  layout.placeBelt(
    [...run({ x: 135, z: 5 }, { x: 135, z: 3 }), ...run({ x: 134, z: 3 }, { x: 132, z: 3 })],
    { end: 2 },
    'pipe',
  );
  feed(130, 0, 'ore');
  layout.place('mixer', { x: 130, z: 0 }, 0);
  layout.placeBelt([{ x: 131, z: -1 }], { start: 2, end: 2 });
  layout.place('loader', { x: 130, z: -2 }, 0);
  layout.placeBelt(
    [...run({ x: 132, z: -1 }, { x: 136, z: -1 }), { x: 136, z: -2 }],
    { start: 2 },
    'pipe',
  );
  const sewer = layout.place('tank', { x: 135, z: -5 }, 0);
  return { furnace, last, washer, sewer };
}

/** A factory entity as FactoryStage sees it: the jobs its frames hand over. */
class GpuFactory {
  private static entities = 0;
  private readonly entityId = ++GpuFactory.entities;
  private readonly stream: InstanceStream;
  private readonly fluidStream: InstanceStream;
  // The whole state the next job sends: the world's own, when the GPU copy must be replaced
  private send?: FactoryState;

  constructor(private readonly world: FactoryWorld) {
    this.stream = {
      key: `${this.entityId}:cargo`,
      entityId: this.entityId,
      capacity: 0,
      draws: 1,
    };
    this.fluidStream = {
      key: `${this.entityId}:fluid`,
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

  cargo(): Promise<Float32Array> {
    return this.records(this.stream);
  }

  fluid(): Promise<Float32Array> {
    return this.records(this.fluidStream);
  }

  private async records(stream: InstanceStream): Promise<Float32Array> {
    const buffers = instanceStreamBuffers(compute.service(ServiceTokens.BUFFER_MANAGER), stream);
    const count = new Uint32Array(await compute.read(buffers.args))[1];
    return new Float32Array(await compute.read(buffers.records)).subarray(
      0,
      count * MESH_INSTANCE_FLOATS,
    );
  }

  private job(ticks: number): FactoryJob {
    this.stream.capacity = this.world.graph.itemPoolSize;
    this.fluidStream.capacity = this.world.layout.pipes.size * 2;
    const job: FactoryJob = {
      entityId: this.entityId,
      program: factoryTickProgram,
      graph: this.world.graph,
      state: this.send,
      ticks,
      cargo: {
        stream: this.stream,
        iconCell: Int32Array.from(this.world.graph.items, (_, i) => 100 + i),
        height: 0.25,
      },
      fluid: {
        stream: this.fluidStream,
        tint: fluidTint(this.world.graph.items.length),
        height: FLUID_HEIGHT,
        radius: FLUID_RADIUS,
        scale: FLUID_SCALE,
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
    expect(world.graph.buildings.length).toBe(34);
    expect(world.graph.linePipe.filter((pipe) => pipe === 1).length).toBe(3);
    expect(world.graph.gridCount).toBe(1);
  });

  it('gives the CPU reference tick integer for integer', async () => {
    const cpu = newWorld();
    const gpuWorld = newWorld();
    const { last, sewer } = layOut(cpu);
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
    expect(cpu.depotContents().get('ingot')).toBeGreaterThan(0);
    expect(cpu.depotContents().get('water')).toBeGreaterThan(0);
    expect(cpu.state.status).toContain(STATUS_UNPOWERED);
    expect(cpu.state.fuel.some((fuel) => fuel >= 0)).toBe(true);
    expect(cpu.state.gridDemand[0]).toBeGreaterThan(cpu.state.gridSupply[0]);
    expect(cpu.contents(sewer).get('sewage')).toBeGreaterThan(0);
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

  it('fills the pipe cells the reference holds fluid in, tinted by the fluid', async () => {
    const world = newWorld();
    layOut(world);
    world.sync();
    for (let i = 0; i < 250; i++) world.step();
    const gpu = new GpuFactory(world);
    await gpu.tick(0);
    const records = await gpu.fluid();

    const expected: string[] = [];
    let corners = 0;
    forEachFluidCell(world.graph, world.state, (x, z, inDir, outDir, item) => {
      if (inDir !== outDir) corners++;
      for (const s of pipeSegments({ x, z, inDir, outDir, layer: 'pipe' }, FLUID_RADIUS)) {
        expected.push(key(s.x, FLUID_HEIGHT, s.z, DIR_X[s.dir], DIR_Z[s.dir], s.length, item + 1));
      }
    });
    const actual: string[] = [];
    for (let o = 0; o < records.length; o += MESH_INSTANCE_FLOATS) {
      const r = records.subarray(o, o + MESH_INSTANCE_FLOATS);
      // rows [dz·scale, 0, dx·length, x], [0, scale, 0, y], [-dx·scale, 0, dz·length, z],
      // params [-1, 0, hue, peak]
      const length = Math.hypot(r[2], r[10]);
      expect(r[5]).toBeCloseTo(FLUID_SCALE);
      expect(r[15]).toBeCloseTo(FLUID_PEAK);
      actual.push(key(r[3], r[7], r[11], -r[8] / r[5], r[0] / r[5], length, r[14]));
    }
    expect(expected.length).toBeGreaterThan(3);
    expect(corners).toBeGreaterThan(0);
    expect(actual.sort()).toEqual(expected.sort());
  });
});

const FLUID_HEIGHT = 3;
const FLUID_RADIUS = 0.25;
const FLUID_SCALE = 0.5;
const FLUID_PEAK = 0.5;

// Item i's tint: hue i + 1 at a peak of FLUID_PEAK
function fluidTint(items: number): Int32Array {
  const table = new Int32Array(items * 2);
  const peak = new Float32Array(table.buffer);
  for (let i = 0; i < items; i++) {
    table[i * 2] = i + 1;
    peak[i * 2 + 1] = FLUID_PEAK;
  }
  return table;
}

function key(...values: number[]): string {
  return values.map((v) => (Math.abs(v) < 5e-5 ? 0 : v).toFixed(4)).join(',');
}
