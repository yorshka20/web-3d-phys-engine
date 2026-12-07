import { readClothRig, type ClothJson, type ClothRig } from '@animation/cloth/cloth';
import type { AnimatedModel, RigNode } from '@animation/rig';
import { beforeAll, describe, expect, it } from 'vitest';
import { composeShaderSource } from '../../../../core/shaders/compose';
import {
  createClothSimulateShaderModule,
  createPalettePatchShaderModule,
} from '../../../../core/shaders/create';
import type { ShaderModule } from '../../../../core/shaders/types/shader';
import type { ClothJob } from '../../../../../frame/types';
import {
  CLOTH_PATCH_WORKGROUP,
  COLLIDER_BYTES,
  MATRIX_BYTES,
  PATCH_BYTES,
  STATE_BYTES,
  STEP_BYTES,
  packClothColliders,
  packClothPatches,
  packClothRig,
  packClothStep,
} from '../clothLayout';

let device: GPUDevice;

// The catalog module composed exactly as the shader manager compiles it
async function compileModule(shader: ShaderModule): Promise<GPUShaderModule> {
  const module = device.createShaderModule({ code: composeShaderSource(shader) });
  const errors = (await module.getCompilationInfo()).messages.filter((m) => m.type === 'error');
  if (errors.length > 0) {
    throw new Error(errors.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('\n'));
  }
  return module;
}

beforeAll(async () => {
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('no WebGPU adapter');
  device = await adapter.requestDevice();
});

const node = (name: string, children: number[] = []): RigNode => ({
  name,
  translation: [0, 0, 0],
  rotation: [0, 0, 0, 1],
  scale: [1, 1, 1],
  children,
});

// Root/A0/A1/A2/A3, and Root/Leg for a collider
const model: AnimatedModel = {
  nodes: [
    node('Root', [1, 5]),
    node('A0', [2]),
    node('A1', [3]),
    node('A2', [4]),
    node('A3'),
    node('Leg'),
  ],
  roots: [0],
  meshes: [],
  instances: [],
};

function chainJson(
  overrides: Partial<ClothJson['cloths'][number]> = {},
  colliders: ClothJson['colliders'] = [],
): ClothJson {
  const nodes = ['A0', 'A0/A1', 'A0/A1/A2', 'A0/A1/A2/A3'];
  const each = (v: number) => nodes.map(() => v);
  return {
    schemaVersion: 1,
    colliders,
    cloths: [
      {
        name: 'chain',
        nodes,
        parents: [-1, 0, 1, 2],
        radius: each(0.01),
        gravity: each(-9.8),
        gravityDirection: [0, 1, 0],
        drag: each(0.05),
        worldMove: each(0),
        worldRotation: each(0),
        maxMoveSpeed: 3,
        maxRotationSpeed: 720,
        stiffness: each(1),
        clampDistance: [0.9, 1],
        averageRotation: true,
        collision: colliders.length > 0,
        friction: 0,
        colliders: colliders.map((_, i) => i),
        blendWeight: 1,
        ...overrides,
      },
    ],
  };
}

// The chain's animated pose: straight out along +x from the origin, 0.1 apart
function animatedChain(rig: ClothRig): Float32Array {
  const anim = new Float32Array(rig.particleCount * 16);
  for (let i = 0; i < rig.particleCount; i++) {
    anim.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, (rig.node[i] - 1) * 0.1, 0, 0, 1], i * 16);
  }
  return anim;
}

function jobOf(rig: ClothRig, colliders: Float32Array, reset: boolean): ClothJob {
  return {
    entityId: 1,
    assetId: 'test',
    rig,
    anim: animatedChain(rig),
    colliders,
    previousColliders: colliders,
    inertiaRotation: new Float32Array([0, 0, 0, 1]),
    inertiaTranslation: new Float32Array(3),
    worldToModel: new Float32Array([0, 0, 0, 1]),
    wind: new Float32Array(4),
    dt: 1 / 60,
    weight: 1,
    reset,
    palettes: [],
  };
}

const storage = (data: ArrayBuffer | ArrayBufferView, extra = 0) => {
  const bytes = data instanceof ArrayBuffer ? data.byteLength : data.byteLength;
  const buffer = device.createBuffer({
    size: Math.max(16, bytes),
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC | extra,
  });
  device.queue.writeBuffer(
    buffer,
    0,
    data instanceof ArrayBuffer ? data : (data as ArrayBufferView & { buffer: ArrayBuffer }),
  );
  return buffer;
};

async function read(buffer: GPUBuffer, bytes: number): Promise<Float32Array> {
  const staging = device.createBuffer({
    size: bytes,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  const encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(buffer, 0, staging, 0, bytes);
  device.queue.submit([encoder.finish()]);
  await staging.mapAsync(GPUMapMode.READ);
  const out = new Float32Array(staging.getMappedRange().slice(0));
  staging.unmap();
  return out;
}

// Step the chain `frames` times; returns each particle's output world matrix
async function simulate(
  json: ClothJson,
  colliders: Float32Array,
  frames: number,
  // Per frame: adjust the job before it steps; what it returns after the step is recorded
  onFrame?: (job: ClothJob, frame: number) => void,
  record?: (world: Float32Array) => number,
  // The model whose rest pose the rig reads (the chain's nodes all at the origin by default)
  rest: AnimatedModel = model,
): Promise<{ rig: ClothRig; world: Float32Array; recorded: number[] }> {
  const rig = readClothRig(rest, json);
  const packed = packClothRig(rig);
  const module = await compileModule(createClothSimulateShaderModule());
  const pipeline = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module, entryPoint: 'simulate' },
  });
  const stepBuffer = device.createBuffer({
    size: STEP_BYTES,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const colliderBytes = new ArrayBuffer(Math.max(1, rig.colliders.count) * 2 * COLLIDER_BYTES);
  const job = jobOf(rig, colliders, true);
  const colliderBuffer = storage(colliderBytes);
  const state = storage(new ArrayBuffer(rig.particleCount * STATE_BYTES));
  const world = storage(new ArrayBuffer(rig.particleCount * MATRIX_BYTES));
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: stepBuffer } },
      { binding: 1, resource: { buffer: storage(packed.particles) } },
      { binding: 2, resource: { buffer: storage(packed.indices) } },
      { binding: 3, resource: { buffer: storage(packed.cloths) } },
      { binding: 4, resource: { buffer: storage(job.anim) } },
      { binding: 5, resource: { buffer: colliderBuffer } },
      { binding: 6, resource: { buffer: state } },
      { binding: 7, resource: { buffer: world } },
      { binding: 8, resource: { buffer: storage(packed.slack) } },
    ],
  });
  const step = new ArrayBuffer(STEP_BYTES);
  const recorded: number[] = [];
  for (let frame = 0; frame < frames; frame++) {
    job.reset = frame === 0;
    onFrame?.(job, frame);
    packClothColliders(job, colliderBytes);
    device.queue.writeBuffer(colliderBuffer, 0, colliderBytes);
    packClothStep(job, step);
    device.queue.writeBuffer(stepBuffer, 0, step);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(1);
    pass.end();
    device.queue.submit([encoder.finish()]);
    if (record) recorded.push(record(await read(world, rig.particleCount * MATRIX_BYTES)));
  }
  return { rig, world: await read(world, rig.particleCount * MATRIX_BYTES), recorded };
}

const position = (world: Float32Array, i: number) => [
  world[i * 16 + 12],
  world[i * 16 + 13],
  world[i * 16 + 14],
];
const distance = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('cloth_simulate.wgsl', () => {
  it('lets a free chain hang under gravity, its root anchored and its bones keeping their length', async () => {
    const { rig, world } = await simulate(chainJson(), new Float32Array(0), 600);
    const root = position(world, 0);
    expect(root).toEqual([0, 0, 0]);
    let previous = root;
    for (let i = 1; i < rig.particleCount; i++) {
      const p = position(world, i);
      expect(distance(p, previous)).toBeGreaterThan(0.09 - 1e-4);
      expect(distance(p, previous)).toBeLessThan(0.1 + 1e-4);
      previous = p;
    }
    // Hanging straight down, at rest
    const tip = position(world, rig.particleCount - 1);
    expect(tip[0]).toBeLessThan(0.02);
    expect(tip[1]).toBeLessThan(-0.27);
  });

  it('keeps a stiff bone at its rest length while it swings, with no ratio limits', async () => {
    // 20 frames in: falling from horizontal, far from rest
    const { rig, world } = await simulate(
      chainJson({ clampDistance: undefined }),
      new Float32Array(0),
      20,
    );
    let previous = position(world, 0);
    for (let i = 1; i < rig.particleCount; i++) {
      const p = position(world, i);
      expect(Math.abs(distance(p, previous) - 0.1)).toBeLessThan(1e-4);
      previous = p;
    }
  });

  it('holds the animated shape where the chain restores fully', async () => {
    const json = chainJson({ restore: [1, 1, 1, 1] });
    const { rig, world } = await simulate(json, new Float32Array(0), 120);
    for (let i = 0; i < rig.particleCount; i++) {
      expect(distance(position(world, i), [(rig.node[i] - 1) * 0.1, 0, 0])).toBeLessThan(1e-3);
    }
  });

  it('bends each joint no farther than its angle limit from the parent bone', async () => {
    const limit = 20;
    const { rig, world } = await simulate(
      chainJson({ clampAngle: [0, limit, limit, limit] }),
      new Float32Array(0),
      300,
    );
    // The animated chain is straight along +x, so each bone's limit is about the bone before it
    // (the first bone's, about its animated direction)
    let previous = position(world, 0);
    let before = [1, 0, 0];
    for (let i = 1; i < rig.particleCount; i++) {
      const p = position(world, i);
      const d = [p[0] - previous[0], p[1] - previous[1], p[2] - previous[2]];
      const length = Math.hypot(...d);
      const cos = (d[0] * before[0] + d[1] * before[1] + d[2] * before[2]) / length;
      expect((Math.acos(Math.min(cos, 1)) * 180) / Math.PI).toBeLessThan(limit + 0.5);
      before = d.map((v) => v / length);
      previous = p;
    }
    // Hanging: the limits add up down the chain
    const last = position(world, rig.particleCount - 1);
    const lastBone = [last[0] - position(world, 2)[0], last[1] - position(world, 2)[1]];
    expect((Math.atan2(-lastBone[1], lastBone[0]) * 180) / Math.PI).toBeGreaterThan(limit * 2);
  });

  it('settles a restoring chain knocked aside without ringing', async () => {
    // A weightless chain that restores toward its straight animated shape; one frame the
    // character jumps 0.1 sideways, leaving the chain behind, then it settles
    const { recorded } = await simulate(
      chainJson({
        gravity: [0, 0, 0, 0],
        drag: [0, 0, 0, 0],
        restore: [0, 0.05, 0.05, 0.05],
        worldMove: [1, 1, 1, 1],
      }),
      new Float32Array(0),
      240,
      (job, frame) => job.inertiaTranslation.set(frame === 10 ? [0, 0, -0.1] : [0, 0, 0]),
      (world) => world[3 * 16 + 14], // the tip's z
    );
    const after = recorded.slice(11);
    expect(Math.abs(after[0])).toBeGreaterThan(0.01);
    // Back to the animated shape, never swinging through it to the other side
    expect(Math.abs(after[after.length - 1])).toBeLessThan(1e-3);
    const sign = Math.sign(after[0]);
    expect(after.every((z) => z * sign > -1e-3)).toBe(true);
  });

  it('keeps the particles out of a capsule under the chain', async () => {
    // A horizontal capsule along z, 0.15 below the chain's middle, radius 0.05
    const capsule: ClothJson['colliders'] = [
      {
        node: 'Leg',
        shape: 'capsule',
        a: [0.2, -0.15, -1],
        b: [0.2, -0.15, 1],
        ra: 0.05,
        rb: 0.05,
      },
    ];
    const { rig, world } = await simulate(
      chainJson({}, capsule),
      new Float32Array([0.2, -0.15, -1, 0.05, 0.2, -0.15, 1, 0.05]),
      600,
    );
    for (let i = 0; i < rig.particleCount; i++) {
      const p = position(world, i);
      expect(Math.hypot(p[0] - 0.2, p[1] + 0.15)).toBeGreaterThan(0.05 + 0.01 - 1e-3);
    }
  });

  it('keeps the bones, not only the joints, out of a capsule thinner than the joint spacing', async () => {
    // A thin capsule along z that the hanging chain's second bone crosses between its joints,
    // which both stay farther from its axis than radius + particle radius
    const axis = [0.005, -0.15];
    const capsule: ClothJson['colliders'] = [
      {
        node: 'Leg',
        shape: 'capsule',
        a: [axis[0], axis[1], -1],
        b: [axis[0], axis[1], 1],
        ra: 0.02,
        rb: 0.02,
      },
    ];
    const { rig, world } = await simulate(
      chainJson({}, capsule),
      new Float32Array([axis[0], axis[1], -1, 0.02, axis[0], axis[1], 1, 0.02]),
      600,
    );
    // Distance in the xy plane from the capsule's axis to each bone segment
    for (let i = 1; i < rig.particleCount; i++) {
      const a = position(world, i - 1);
      const b = position(world, i);
      const d = [b[0] - a[0], b[1] - a[1]];
      const t = Math.min(
        1,
        Math.max(0, ((axis[0] - a[0]) * d[0] + (axis[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)),
      );
      const gap = Math.hypot(a[0] + d[0] * t - axis[0], a[1] + d[1] * t - axis[1]);
      expect(gap).toBeGreaterThan(0.02 + 0.01 - 2e-3);
    }
  });

  it('sweeps a fast collider across the substeps, pushing the cloth the way it moves', async () => {
    // The hanging chain's middle particle sits at x = 0, y = -0.2. A capsule along z touches it
    // from the left, then in one frame moves 0.1 to the right: its centre ends 0.02 past the
    // particle. Taken at once it would push the particle out on the left, the leg through the
    // cloth; swept, it pushes the particle ahead of it to the right.
    const capsuleAt = (x: number) => new Float32Array([x, -0.2, -1, 0.05, x, -0.2, 1, 0.05]);
    const capsule: ClothJson['colliders'] = [
      { node: 'Leg', shape: 'capsule', a: [-1, -0.2, -1], b: [-1, -0.2, 1], ra: 0.05, rb: 0.05 },
    ];
    const settle = 600;
    const { recorded } = await simulate(
      chainJson({}, capsule),
      capsuleAt(-1),
      settle + 2,
      (job, frame) => {
        job.previousColliders = job.colliders;
        job.colliders = capsuleAt(frame < settle ? -1 : frame === settle ? -0.06 : 0.04);
        if (frame === 0) job.previousColliders = job.colliders;
      },
      (world) => position(world, 2)[0],
    );
    expect(recorded[settle - 1]).toBeCloseTo(0, 2);
    expect(recorded[settle + 1]).toBeGreaterThan(0.04);
  });

  it('takes the overlap the rest pose is authored with as the garment shape, not a contact', async () => {
    // At rest the chain lies along +x, 0.1 apart; a capsule along z at its third particle
    // (x = 0.2) reaches 0.04 into it. Held to its animated shape, nothing pushes it out.
    const rest: AnimatedModel = {
      ...model,
      nodes: model.nodes!.map((n, i) => ({
        ...n,
        translation: i >= 2 && i <= 4 ? [0.1, 0, 0] : [0, 0, 0],
      })),
    };
    const capsule: ClothJson['colliders'] = [
      { node: 'Leg', shape: 'capsule', a: [0.2, 0, -1], b: [0.2, 0, 1], ra: 0.03, rb: 0.03 },
    ];
    let previous: number[] | undefined;
    const { world, recorded } = await simulate(
      chainJson({ restore: [1, 1, 1, 1], gravity: [0, 0, 0, 0] }, capsule),
      new Float32Array([0.2, 0, -1, 0.03, 0.2, 0, 1, 0.03]),
      300,
      undefined,
      (frame) => {
        const now = position(frame, 2);
        const moved = previous ? distance(now, previous) : 0;
        previous = now;
        return moved;
      },
      rest,
    );
    expect(distance(position(world, 2), [0.2, 0, 0])).toBeLessThan(1e-4);
    expect(Math.max(...recorded.slice(100))).toBeLessThan(1e-6);
  });

  it('drifts a hanging chain downwind as far as the chain takes the wind, and not at all in still air', async () => {
    const tipZ = async (influence: number, speed: number) => {
      const json = chainJson({ wind: { influence, randomScale: 0, synchronization: 1 } });
      const { rig, world } = await simulate(json, new Float32Array(0), 600, (job) => {
        job.wind.set([0, 0, speed, 0]);
      });
      return position(world, rig.particleCount - 1)[2];
    };
    expect(Math.abs(await tipZ(1, 0))).toBeLessThan(1e-4);
    expect(Math.abs(await tipZ(0, 10))).toBeLessThan(1e-4);
    const half = await tipZ(0.5, 10);
    const full = await tipZ(1, 10);
    expect(half).toBeGreaterThan(0.01);
    expect(full).toBeGreaterThan(half);
  });

  it('turns each bone to point at its simulated child', async () => {
    const { world } = await simulate(chainJson(), new Float32Array(0), 600);
    // Bone 1's x axis (its animated child direction) now points at particle 2
    const p1 = position(world, 1);
    const p2 = position(world, 2);
    const dir = [p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]];
    const length = Math.hypot(...dir);
    const xAxis = [world[16], world[17], world[18]];
    expect(xAxis[0] * dir[0] + xAxis[1] * dir[1] + xAxis[2] * dir[2]).toBeGreaterThan(
      length * 0.999,
    );
  });
});

describe('palette_patch.wgsl', () => {
  it('writes simulated matrix × inverse bind into the joint entries it names', async () => {
    const module = await compileModule(createPalettePatchShaderModule());
    const pipeline = await device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint: 'patch_palette' },
    });
    const translate = (x: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
    const clothWorld = new Float32Array([...translate(1), ...translate(2)]);
    const { patches, step } = packClothPatches({
      skinIndex: 0,
      skinKey: 's0',
      matrices: new Float32Array(48),
      entries: new Uint32Array([1, 2]),
      inverseBinds: new Float32Array(translate(-0.5)),
    });
    const palette = storage(new Float32Array(48).fill(7));
    const count = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(count, 0, step);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: count } },
          { binding: 1, resource: { buffer: storage(clothWorld) } },
          { binding: 2, resource: { buffer: storage(patches) } },
          { binding: 3, resource: { buffer: palette } },
        ],
      }),
    );
    pass.dispatchWorkgroups(Math.ceil(1 / CLOTH_PATCH_WORKGROUP));
    pass.end();
    device.queue.submit([encoder.finish()]);
    const out = await read(palette, 48 * 4);
    expect([...out.subarray(32, 48)]).toEqual(translate(1.5));
    expect(out[0]).toBe(7);
    expect(out[16]).toBe(7);
    expect(PATCH_BYTES).toBe(80);
  });
});
