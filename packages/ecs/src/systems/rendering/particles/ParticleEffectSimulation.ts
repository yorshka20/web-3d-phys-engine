import type { VfxEffect } from '@renderer/assets/vfx/types';
import type { ParticleBatch } from '@renderer/frame/types';
import type { GeometryData } from '@renderer/geometry/GeometryFactory';
import { mat4, quat, vec3 } from 'gl-matrix';
import {
  lerpMatrix,
  ParticleSystemSimulation,
  type ParticleStepInput,
} from './ParticleSystemSimulation';
import { systemSeed } from './random';
import type { ParticleShapeMesh } from './shape';

/** The fixed simulation step, in effect seconds. */
export const PARTICLE_STEP = 1 / 60;
/**
 * Steps simulated per frame at most. A jump further than this (a scrub across a long clip)
 * catches up over the following frames instead of stalling one.
 */
export const PARTICLE_MAX_STEPS_PER_FRAME = 600;

export type ParticleMaterial = ParticleBatch['material'];

/** What the spawner resolved for the effect's renderers: the simulation loads nothing. */
export interface ParticleEffectResources {
  // By VfxRenderer.material name
  materials: Record<string, { material: ParticleMaterial; materialKey: string }>;
  // By mesh file (VfxRenderer.mesh): the geometry a mesh-mode batch draws, under its geometry
  // identity (ParticleBatch.meshGeometryId / meshGeometry)
  meshes?: Record<string, { geometryId: string; geometry: GeometryData }>;
  // By mesh file (VfxShape.mesh): vertex data for mesh-shape emission
  shapeMeshes?: Record<string, ParticleShapeMesh>;
}

/** What the simulation could not take on, counted per effect for the conversion report. */
export interface ParticleEffectSkipped {
  inactiveSystems: number; // on an inactive node
  unresolvedRenderers: number; // material (or particle mesh) missing: simulated, not drawn
  subEmitters: number; // module kept, not simulated yet
  trails: number; // module kept, not simulated yet
  meshShapesWithoutData: number; // emitted from the shape origin
}

interface SimulatedSystem {
  index: number;
  simulation: ParticleSystemSimulation;
  // The system's node relative to the effect root
  nodeMatrix: mat4;
  batch: ParticleBatch | null;
}

function nodeToRoot(effect: VfxEffect, index: number, out: mat4): { active: boolean } {
  mat4.identity(out);
  const local = mat4.create();
  const rotation = quat.create();
  let active = true;
  // Walk to the root, prepending each parent; the guard stops a malformed cycle
  for (let n = index, guard = 0; n >= 0 && guard < effect.nodes.length; guard++) {
    const node = effect.nodes[n];
    if (!node) break;
    active &&= node.active;
    quat.normalize(rotation, node.rotation);
    mat4.fromRotationTranslationScale(local, rotation, node.position, node.scale);
    mat4.multiply(out, local, out);
    n = node.parent;
  }
  return { active };
}

/**
 * One effect instance's simulation: its systems, the clock they share and the emitter pose
 * they move with.
 *
 * Every system advances in fixed steps of PARTICLE_STEP effect seconds, so the state at a time
 * is the same whatever frame rate reached it. Going back in time resets and re-simulates from
 * zero. The emitter's world pose at each step is recorded when `recordPoses` is set (a clip
 * clock, which can rewind): a re-simulation replays the poses the emitter had, so world-space
 * particles reappear where they were left; steps never visited are interpolated between the
 * last recorded pose and the current one.
 */
export class ParticleEffectSimulation {
  readonly effect: VfxEffect;
  readonly systems: SimulatedSystem[] = [];
  readonly skipped: ParticleEffectSkipped;
  // Drawable systems' batches, in system order
  readonly batches: ParticleBatch[] = [];

  steps = 0; // whole steps simulated since time 0
  private remainder = 0;
  private readonly recordPoses: boolean;
  private poses = new Float32Array(0); // 16 per recorded step, the root's world matrix
  private recordedSteps = -1; // highest recorded step index

  private readonly rootStart = mat4.create();
  private readonly rootEnd = mat4.create();
  private readonly frameRoot = mat4.create();
  private readonly interpolateFrom = mat4.create();
  private readonly stepInput: ParticleStepInput = {
    previous: mat4.create(),
    current: mat4.create(),
    emitting: true,
  };
  private readonly systemMatrix = mat4.create();

  constructor(
    effect: VfxEffect,
    resources: ParticleEffectResources,
    batchKeyPrefix: string,
    recordPoses: boolean,
  ) {
    this.effect = effect;
    this.recordPoses = recordPoses;
    this.skipped = {
      inactiveSystems: 0,
      unresolvedRenderers: 0,
      subEmitters: 0,
      trails: 0,
      meshShapesWithoutData: 0,
    };
    effect.systems.forEach((def, index) => {
      const nodeMatrix = mat4.create();
      const { active } = nodeToRoot(effect, def.node, nodeMatrix);
      if (!active) {
        this.skipped.inactiveSystems++;
        return;
      }
      if (def.subEmitters?.length) this.skipped.subEmitters += def.subEmitters.length;
      if (def.trails) this.skipped.trails++;
      const shapeMesh = def.shape?.mesh ? resources.shapeMeshes?.[def.shape.mesh] : undefined;
      if (def.shape?.type === 'mesh' && !shapeMesh) this.skipped.meshShapesWithoutData++;
      const node = effect.nodes[def.node];
      const simulation = new ParticleSystemSimulation(
        def,
        systemSeed(def.seed, index),
        node ? node.scale : [1, 1, 1],
        shapeMesh,
      );
      const batch = this.createBatch(def, index, resources, batchKeyPrefix);
      if (batch) this.batches.push(batch);
      this.systems.push({ index, simulation, nodeMatrix, batch });
    });
  }

  private createBatch(
    def: VfxEffect['systems'][number],
    index: number,
    resources: ParticleEffectResources,
    batchKeyPrefix: string,
  ): ParticleBatch | null {
    const renderer = def.renderer;
    if (renderer.mode === 'none') return null;
    const material = renderer.material ? resources.materials[renderer.material] : undefined;
    const mesh =
      renderer.mode === 'mesh' && renderer.mesh ? resources.meshes?.[renderer.mesh] : undefined;
    if (!material || (renderer.mode === 'mesh' && !mesh)) {
      this.skipped.unresolvedRenderers++;
      return null;
    }
    const sheet = def.textureSheet;
    return {
      batchKey: `${batchKeyPrefix}:${index}`,
      materialKey: material.materialKey,
      material: material.material,
      mode: renderer.mode,
      meshGeometryId: mesh?.geometryId,
      meshGeometry: mesh?.geometry,
      alignment: renderer.alignment,
      pivot: [...renderer.pivot],
      flip: [...renderer.flip],
      lengthScale: renderer.lengthScale,
      velocityScale: renderer.velocityScale,
      sheetTiles: sheet ? [Math.max(1, sheet.tilesX), Math.max(1, sheet.tilesY)] : [1, 1],
      vertexStreams: [...renderer.vertexStreams],
      count: 0,
      instances: new Float32Array(0),
      sortingOrder: renderer.sortingOrder,
      sortingFudge: renderer.sortingFudge,
      center: [0, 0, 0],
      worldMatrix: mat4.create(),
    };
  }

  /** Effect seconds simulated so far. */
  get time(): number {
    return this.steps * PARTICLE_STEP + this.remainder;
  }

  reset(): void {
    this.steps = 0;
    this.remainder = 0;
    for (const system of this.systems) system.simulation.reset();
  }

  /**
   * Brings the simulation to effect time `target` with the effect root at `root` (world) now.
   * Emission stops for steps at or after `stopEmittingAt`.
   */
  advance(target: number, root: mat4, stopEmittingAt: number | undefined): void {
    target = Math.max(0, target);
    const goal = Math.floor(target / PARTICLE_STEP + 1e-6);
    if (goal < this.steps) this.reset();
    mat4.copy(this.frameRoot, root);

    if (this.recordPoses && this.recordedSteps < 0) this.record(0, root);
    // Interpolation origin for steps never visited: the last known pose
    const fromStep = this.recordPoses ? this.recordedSteps : this.steps;
    if (this.recordPoses) this.pose(fromStep, this.rootEnd);
    else mat4.copy(this.rootEnd, this.lastRoot ?? root);
    mat4.copy(this.rootStart, this.rootEnd);
    mat4.copy(this.interpolateFrom, this.rootEnd);
    const from = this.interpolateFrom;

    const last = Math.min(goal, this.steps + PARTICLE_MAX_STEPS_PER_FRAME);
    const input = this.stepInput;
    while (this.steps < last) {
      const next = this.steps + 1;
      if (this.recordPoses && next <= this.recordedSteps) {
        this.pose(this.steps, this.rootStart);
        this.pose(next, this.rootEnd);
      } else {
        mat4.copy(this.rootStart, this.rootEnd);
        const span = goal - fromStep;
        const f = span > 0 ? (next - fromStep) / span : 1;
        lerpMatrix(this.rootEnd, from, root, f);
        if (this.recordPoses) this.record(next, this.rootEnd);
      }
      input.emitting = stopEmittingAt === undefined || this.steps * PARTICLE_STEP < stopEmittingAt;
      for (const system of this.systems) {
        mat4.multiply(input.previous, this.rootStart, system.nodeMatrix);
        mat4.multiply(input.current, this.rootEnd, system.nodeMatrix);
        system.simulation.step(PARTICLE_STEP, input);
      }
      this.steps = next;
    }
    this.remainder = this.steps === goal ? target - goal * PARTICLE_STEP : 0;
    this.lastRoot ??= mat4.create();
    mat4.copy(this.lastRoot, root);
  }

  // The root pose of the previous frame (free clock: the interpolation origin)
  private lastRoot: mat4 | undefined;

  /** All systems are done: nothing alive, nothing more to emit. */
  finished(stopEmittingAt: number | undefined): boolean {
    const emitting = stopEmittingAt === undefined || this.time < stopEmittingAt;
    return this.systems.every((s) => s.simulation.finished(emitting));
  }

  /** Writes this frame's instances into the batches. */
  write(camera: vec3 | undefined): void {
    for (const system of this.systems) {
      const batch = system.batch;
      if (!batch) continue;
      mat4.multiply(this.systemMatrix, this.frameRoot, system.nodeMatrix);
      const simulation = system.simulation;
      batch.instances = simulation.write({
        matrix: this.systemMatrix,
        remainder: this.remainder,
        camera,
      });
      batch.count = simulation.count;
      batch.center[0] = simulation.center[0];
      batch.center[1] = simulation.center[1];
      batch.center[2] = simulation.center[2];
      mat4.copy(batch.worldMatrix, this.systemMatrix);
    }
  }

  private record(step: number, matrix: mat4): void {
    if ((step + 1) * 16 > this.poses.length) {
      const grown = new Float32Array(Math.max(1024, this.poses.length * 2));
      grown.set(this.poses);
      this.poses = grown;
    }
    this.poses.set(matrix, step * 16);
    if (step > this.recordedSteps) this.recordedSteps = step;
  }

  private pose(step: number, out: mat4): void {
    for (let i = 0; i < 16; i++) out[i] = this.poses[step * 16 + i];
  }
}
