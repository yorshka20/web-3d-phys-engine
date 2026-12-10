import type RAPIER from '@dimforge/rapier3d-compat';
import { HUMAN_BONES } from '@animation/humanoid/humanoid';
import { mat4, quat, vec3 } from 'gl-matrix';
import { createNoise4D } from 'simplex-noise';
import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import { WakeEmitterComponent } from '../../components/physics/WakeEmitterComponent';
import {
  type PropStrike,
  PropStrikesComponent,
  type StrikeCenter,
  type StrikeEffect,
} from '../../components/combat/PropStrikesComponent';
import { SpawnedHostComponent } from '../../components/combat/SpawnedHostComponent';
import { WeaponBladeComponent } from '../../components/combat/WeaponBladeComponent';
import { SkillSpawnsComponent } from '../../components/combat/SkillSpawnsComponent';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { MeshRenderComponent } from '../../components/rendering/render/MeshRenderComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import type { Entity } from '../../core/ecs/Entity';
import { System } from '../../core/ecs/System';
import type { Vec3 } from '../../types/types';
import { resolveGLTFModel } from '../animation/skeletonModel';
import { ParticleRandom } from '../rendering/particles/random';
import { CollisionWorldSystem } from './CollisionWorldSystem';
import { type AirSource, airAt, type BlastWave, type Turbulence } from './propAir';

// The size of the air's eddies (metres) and how fast they turn over (a second)
const EDDY_SIZE = 0.3;
const EDDY_RATE = 2;
const UP: Vec3 = [0, 1, 0];
const DOWN: Vec3 = [0, -1, 0];
// Metres: how near the ground a blast's center lies for its wave to run along it
const GROUND_PROBE = 0.5;
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
// The blade's swept quad below this area, as a share of its length squared, is a line: the
// blade stood still or moved along itself
const FLAT_SWEEP = 1e-4;

/** A blast wave running: its air speed at the start, how fast its front runs and how far. */
export type RunningWave = BlastWave & { start: number; speed: number; reach: number };

/** A pull dealt this frame: the props within `radius` of `center` are thrown toward it. */
export interface PropPull {
  center: vec3;
  radius: number;
  share: number;
  flight: number;
}

/**
 * A blade's sweep this frame under one of its wielder's sweep strikes: the shape it swept
 * between its ends last frame (`before`: from, then to) and now, placed at `at` / `rotation`.
 */
export interface PropSweep {
  strike: PropStrike;
  effect: Extract<StrikeEffect, { kind: 'sweep' }>;
  shape: RAPIER.Shape;
  at: Vec3;
  rotation: { x: number; y: number; z: number; w: number };
  // The blade's thickness, world units
  radius: number;
  // A sphere about the swept quad's corners (the blade's thickness not in it)
  center: Vec3;
  bound: number;
  inside(point: Vec3): boolean;
  /** Where along the blade `point` was met: its point there into `target`, velocity there into `velocity`. */
  bladeAt(point: vec3, target: vec3, velocity: vec3): void;
}

/**
 * What acts on the loose props this frame, for the systems that move them (PropPileSystem,
 * PropDynamicsSystem): the moving air — every wake point at its velocity since the last frame,
 * and the blast waves running — the pulls dealt and the blades sweeping.
 */
export class PropActions {
  readonly sources: AirSource[] = [];
  waves: RunningWave[] = [];
  readonly pulls: PropPull[] = [];
  readonly sweeps: PropSweep[] = [];
  time = 0;

  constructor(private readonly noise: (x: number, y: number, z: number, w: number) => number) {}

  /** The air's velocity at `point` (airAt over this frame's sources and waves). */
  air(out: vec3, point: Vec3 | vec3, turbulence: number, eddies: Turbulence, swirl: vec3): vec3 {
    return airAt(out, point as Vec3, this.sources, this.waves, turbulence, eddies, swirl);
  }

  /** The turbulent field of eddies EDDY_SIZE metres across, turning over at EDDY_RATE. */
  eddies(unit: number): Turbulence {
    const size = EDDY_SIZE * unit;
    const s = this.time * EDDY_RATE;
    const noise = this.noise;
    return (out, p) =>
      vec3.set(
        out,
        noise(p[0] / size, p[1] / size, p[2] / size, s),
        noise(p[0] / size + 31.4, p[1] / size, p[2] / size, s),
        noise(p[0] / size, p[1] / size + 47.2, p[2] / size, s),
      );
  }
}

/**
 * Gathers what acts on the loose props this frame (PropActions) from the frame's final poses:
 * the wakes' air, the strikes the casts open (a pull or a blast is dealt once) and the blades of
 * the sweeps going on.
 */
export class PropActionSystem extends System {
  static readonly systemName = 'PropActionSystem';

  private readonly random = new ParticleRandom(0xa1e);
  readonly actions = new PropActions(createNoise4D(() => this.random.next()));
  private readonly bones = new WeakMap<WakeEmitterComponent, Int32Array>();
  private readonly placement = mat4.create();
  private readonly point = vec3.create();

  constructor() {
    super(PropActionSystem.systemName, SystemPriorities.PROP_ACTIONS, 'render');
  }

  update(deltaTime: number): void {
    const collision = this.world.getSystem<CollisionWorldSystem>(
      CollisionWorldSystem.systemName,
      this.priority,
    );
    this.actions.time += deltaTime;
    this.gatherWakes(deltaTime);
    this.spread(deltaTime);
    this.strike(collision);
    this.sweep(collision?.module, deltaTime);
  }

  // The air sources of this frame: every wake point, moving at its velocity since the last one
  private gatherWakes(deltaTime: number): void {
    const sources = this.actions.sources;
    let used = 0;
    for (const entity of this.world.getEntitiesWithComponents([
      WakeEmitterComponent,
      Transform3DComponent,
    ])) {
      const wake = entity.getComponent<WakeEmitterComponent>(WakeEmitterComponent.componentName);
      // What is not drawn (a weapon put away) moves no air
      if (!drawn(entity)) {
        wake.primed = false;
        continue;
      }
      const world = entity
        .getComponent<Transform3DComponent>(Transform3DComponent.componentName)
        .getWorldMatrix(this.placement);
      const scale = Math.hypot(world[0], world[1], world[2]);
      const nodes = this.nodesOf(entity, wake);
      const pose = entity.tryGetComponent(SkeletonComponent)?.worldMatrices;
      wake.points.forEach((point, i) => {
        const at = vec3.copy(this.point, point.local);
        if (point.bone) {
          const node = nodes?.[i] ?? -1;
          if (node < 0 || !pose) return;
          vec3.transformMat4(at, at, pose.subarray(node * 16, node * 16 + 16));
        }
        vec3.transformMat4(at, at, world);
        const previous = wake.previous.subarray(i * 3, i * 3 + 3);
        if (wake.primed && deltaTime > 0) {
          const source = (sources[used++] ??= {
            center: vec3.create(),
            radius: 0,
            velocity: vec3.create(),
          });
          vec3.copy(source.center, at);
          source.radius = point.radius * scale;
          vec3.subtract(source.velocity, at, previous);
          vec3.scale(source.velocity, source.velocity, 1 / deltaTime);
        }
        previous.set(at);
      });
      wake.primed = true;
    }
    sources.length = used;
  }

  // Runs each blast wave's front on, its air weakening as one over the distance once the front is
  // past its width, until it has gone its reach
  private spread(deltaTime: number): void {
    for (const wave of this.actions.waves) {
      wave.front += wave.speed * deltaTime;
      wave.peak = wave.start * Math.min(1, wave.width / wave.front);
    }
    this.actions.waves = this.actions.waves.filter((wave) => wave.front - wave.width < wave.reach);
  }

  // Deals the one-off strikes the casts opened: a pull for this frame, a blast's wave set off
  private strike(collision: CollisionWorldSystem | null): void {
    this.actions.pulls.length = 0;
    if (!collision?.module) return;
    for (const caster of this.world.getEntitiesWithComponents([
      PropStrikesComponent,
      Transform3DComponent,
    ])) {
      const strikes = caster.getComponent<PropStrikesComponent>(PropStrikesComponent.componentName);
      for (const strike of strikes.active) {
        const effect = strike.effect;
        if (effect.kind === 'sweep' || strike.dealt) continue;
        strike.dealt = true;
        const placement = caster
          .getComponent<Transform3DComponent>(Transform3DComponent.componentName)
          .getWorldMatrix(this.placement);
        const scale = Math.hypot(placement[0], placement[1], placement[2]);
        // A center the cast has not found: the strike lands nowhere
        const center = this.centerOf(caster, effect.center);
        if (!center) continue;
        if (effect.kind === 'blast') {
          // A blast runs along the ground: an impact in the air sets none off
          const probe = GROUND_PROBE * scale;
          const above: Vec3 = [center[0], center[1] + probe, center[2]];
          if (!collision.castGround(above, DOWN, 2 * probe)) continue;
          this.actions.waves.push({
            center,
            front: 0,
            width: effect.width * scale,
            peak: effect.peak * scale,
            start: effect.peak * scale,
            speed: effect.speed * scale,
            reach: effect.reach * scale,
          });
          continue;
        }
        this.actions.pulls.push({
          center,
          radius: effect.radius * scale,
          share: effect.share,
          flight: effect.flight,
        });
      }
    }
  }

  // The sweeps of the blades whose wielders have one on, between the blade's ends last frame and
  // now
  private sweep(rapier: typeof RAPIER | undefined, deltaTime: number): void {
    this.actions.sweeps.length = 0;
    for (const entity of this.world.getEntitiesWithComponents([
      WeaponBladeComponent,
      Transform3DComponent,
    ])) {
      const blade = entity.getComponent<WeaponBladeComponent>(WeaponBladeComponent.componentName);
      const placement = entity
        .getComponent<Transform3DComponent>(Transform3DComponent.componentName)
        .getWorldMatrix(this.placement);
      const from = vec3.transformMat4(vec3.create(), blade.from, placement);
      const to = vec3.transformMat4(vec3.create(), blade.to, placement);
      const shown = drawn(entity);
      const strikes = this.world.getEntityById(blade.host)?.tryGetComponent(PropStrikesComponent);
      const sweeping = strikes?.active.filter((strike) => strike.effect.kind === 'sweep') ?? [];
      if (rapier && shown && blade.primed && deltaTime > 0 && sweeping.length > 0) {
        const scale = Math.hypot(placement[0], placement[1], placement[2]);
        const swept = sweptBy(rapier, blade.previous, from, to, blade.radius * scale, deltaTime);
        for (const strike of sweeping) {
          const effect = strike.effect as PropSweep['effect'];
          this.actions.sweeps.push({ ...swept, strike, effect });
        }
      }
      blade.previous.set(from, 0);
      blade.previous.set(to, 3);
      blade.primed = shown;
    }
  }

  // Where a strike centers: the caster, the entity its cast spawned last, or the first target its
  // cast keeps under a context name; undefined when the context names nothing there is
  private centerOf(caster: Entity, center: StrikeCenter): vec3 | undefined {
    let from: Entity | undefined = caster;
    if (center === 'spawned') {
      for (const spawned of this.world.getEntitiesWithComponents([
        SpawnedHostComponent,
        Transform3DComponent,
      ])) {
        const host = spawned.getComponent<SpawnedHostComponent>(SpawnedHostComponent.componentName);
        if (host.owner === caster.id && (from === caster || spawned.numericId > from!.numericId)) {
          from = spawned;
        }
      }
    } else if (typeof center === 'object') {
      const [first] =
        caster.tryGetComponent(SkillSpawnsComponent)?.context.get(center.context) ?? [];
      if (!first) return undefined;
      if ('point' in first) return vec3.clone(first.point);
      from = this.world.getEntityById(first.entity);
    }
    const placement = from?.tryGetComponent(Transform3DComponent)?.getWorldMatrix(this.placement);
    return placement && mat4.getTranslation(vec3.create(), placement);
  }

  // The skeleton nodes of a wake's bone points (-1 for none), from its model's humanoid binding
  private nodesOf(entity: Entity, wake: WakeEmitterComponent): Int32Array | undefined {
    if (!wake.points.some((point) => point.bone)) return undefined;
    const model = resolveGLTFModel(entity);
    const binding = model?.humanoid;
    if (!model || !binding) return undefined;
    let nodes = this.bones.get(wake);
    if (!nodes) {
      nodes = Int32Array.from(wake.points, (point) => {
        if (!point.bone) return -1;
        const rig = binding.rig.bones[HUMAN_BONES.indexOf(point.bone)];
        return rig >= 0 ? binding.nodes[rig] : -1;
      });
      this.bones.set(wake, nodes);
    }
    return nodes;
  }
}

// The shape a blade `radius` thick swept from its ends `previous` (from, then to) to `from` /
// `to`: a capsule when the quad between them is flat, else the quad rounded by the thickness
function sweptBy(
  rapier: typeof RAPIER,
  previous: Float32Array,
  from: vec3,
  to: vec3,
  radius: number,
  deltaTime: number,
): Omit<PropSweep, 'strike' | 'effect'> {
  const before = Float32Array.from(previous);
  const length = vec3.distance(from, to);
  // The quad's diagonals cross at a right angle to it; no cross, no quad
  const one = vec3.fromValues(to[0] - before[0], to[1] - before[1], to[2] - before[2]);
  const other = vec3.fromValues(from[0] - before[3], from[1] - before[4], from[2] - before[5]);
  const flat = vec3.length(vec3.cross(vec3.create(), one, other)) < FLAT_SWEEP * length * length;
  let shape: RAPIER.Shape;
  let at: Vec3 = [0, 0, 0];
  let rotation = IDENTITY;
  if (flat) {
    const middle = vec3.lerp(vec3.create(), from, to, 0.5);
    at = [middle[0], middle[1], middle[2]];
    const along = vec3.normalize(vec3.create(), vec3.subtract(vec3.create(), to, from));
    const [x, y, z, w] = quat.rotationTo(quat.create(), UP, along);
    rotation = { x, y, z, w };
    shape = new rapier.Capsule(length / 2, radius);
  } else {
    const hull = new Float32Array(12);
    hull.set(before);
    hull.set(from, 6);
    hull.set(to, 9);
    shape = new rapier.RoundConvexPolyhedron(hull, null, radius);
  }
  const middle = vec3.create();
  const corners = [before.subarray(0, 3), before.subarray(3, 6), from, to];
  for (const corner of corners) vec3.scaleAndAdd(middle, middle, corner, 0.25);
  let bound = 0;
  for (const corner of corners) bound = Math.max(bound, vec3.distance(middle, corner));
  const axis = vec3.subtract(vec3.create(), to, from);
  const offset = vec3.create();
  return {
    shape,
    at,
    rotation,
    radius,
    center: [middle[0], middle[1], middle[2]],
    bound,
    inside: (p) =>
      shape.containsPoint({ x: at[0], y: at[1], z: at[2] }, rotation, {
        x: p[0],
        y: p[1],
        z: p[2],
      }),
    bladeAt: (point, target, velocity) => {
      vec3.subtract(offset, point, from);
      const along = Math.min(1, Math.max(0, vec3.dot(offset, axis) / (length * length)));
      for (let k = 0; k < 3; k++) {
        const end = before[k] + (before[k + 3] - before[k]) * along;
        const now = from[k] + (to[k] - from[k]) * along;
        velocity[k] = (now - end) / deltaTime;
        target[k] = now;
      }
    },
  };
}

// Whether the entity is drawn: one with nothing to draw counts as drawn
function drawn(entity: Entity): boolean {
  return entity.tryGetComponent(MeshRenderComponent)?.visible !== false;
}
