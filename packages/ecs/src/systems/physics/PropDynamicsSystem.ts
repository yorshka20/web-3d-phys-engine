import type RAPIER from '@dimforge/rapier3d-compat';
import { HUMAN_BONES } from '@animation/humanoid/humanoid';
import { mat3, mat4, quat, vec3 } from 'gl-matrix';
import { createNoise4D } from 'simplex-noise';
import { MESH_INSTANCE, MESH_INSTANCE_FLOATS } from '@renderer/frame/types';
import {
  type RigidPropKind,
  RigidPropsComponent,
} from '../../components/physics/RigidPropsComponent';
import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import { WakeEmitterComponent } from '../../components/physics/WakeEmitterComponent';
import {
  type PropStrike,
  PropStrikesComponent,
  type StrikeCenter,
} from '../../components/combat/PropStrikesComponent';
import { SpawnedHostComponent } from '../../components/combat/SpawnedHostComponent';
import { WeaponBladeComponent } from '../../components/combat/WeaponBladeComponent';
import { InstanceRenderComponent } from '../../components/rendering/InstanceRenderComponent';
import { SkeletonComponent } from '../../components/rendering/SkeletonComponent';
import { MeshRenderComponent } from '../../components/rendering/render/MeshRenderComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import type { Entity } from '../../core/ecs/Entity';
import type { Vec3 } from '../../types/types';
import { System } from '../../core/ecs/System';
import { resolveGLTFModel } from '../animation/skeletonModel';
import { ParticleRandom } from '../rendering/particles/random';
import { CollisionWorldSystem, GRAVITY } from './CollisionWorldSystem';
import {
  aeroForce,
  type AirSource,
  airAt,
  type BlastWave,
  quatOf,
  throwVelocity,
  type Turbulence,
} from './propAir';

// How strongly a wake swirls, as a share of its speed, and the size of its eddies (metres) and
// how fast they turn over (a second)
const TURBULENCE = 0.6;
const EDDY_SIZE = 0.3;
const EDDY_RATE = 2;
// Air slower than this (world units a second) leaves a resting prop asleep
const STILL_AIR = 1e-3;
const DOWN: Vec3 = [0, -1, 0];
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
const UP: Vec3 = [0, 1, 0];
// The blade's swept quad below this area, as a share of its length squared, is a line: the
// blade stood still or moved along itself
const FLAT_SWEEP = 1e-4;

/**
 * The loose props (RigidPropsComponent) against the frame's final poses. The air moves with
 * every wake (WakeEmitterComponent) — each point at its own velocity this frame — and every prop
 * takes the force of the air at it (propAir: still air is drag too, which is what makes a leaf
 * flutter down), left on its body for the collision world's next steps. Each prop's pose, as the
 * world stepped it this frame, goes into its kind's instance batch.
 */
export class PropDynamicsSystem extends System {
  private readonly sources: AirSource[] = [];
  private readonly reached: RAPIER.RigidBody[] = [];
  // The blast waves running: each with its air speed at the start, how fast its front runs and
  // how far
  private waves: (BlastWave & { start: number; speed: number; reach: number })[] = [];
  private readonly bladeFrom = vec3.create();
  private readonly bladeTo = vec3.create();
  // The blade's ends last frame and now: the corners of the quad it swept
  private readonly hull = new Float32Array(12);
  private readonly bones = new WeakMap<WakeEmitterComponent, Int32Array>();
  private readonly random = new ParticleRandom(0xa1e);
  private readonly noise = createNoise4D(() => this.random.next());
  private time = 0;

  private readonly rotation = mat3.create();
  private readonly orientation = quat.create();
  private readonly placement = mat4.create();
  private readonly point = vec3.create();
  private readonly center = vec3.create();
  private readonly target = vec3.create();
  private readonly air = vec3.create();
  private readonly swirl = vec3.create();
  private readonly velocity = vec3.create();
  private readonly force = vec3.create();
  private readonly offset = vec3.create();
  private readonly scratch = { normal: vec3.create(), along: vec3.create(), axis: vec3.create() };

  constructor() {
    super('PropDynamicsSystem', SystemPriorities.PROP_DYNAMICS, 'render');
  }

  update(deltaTime: number): void {
    const collision = this.world.getSystem<CollisionWorldSystem>(
      CollisionWorldSystem.systemName,
      this.priority,
    );
    if (!collision) return;
    this.time += deltaTime;
    this.gatherWakes(deltaTime);
    this.spread(deltaTime);
    this.strike(collision);
    this.sweep(collision, deltaTime);
    for (const entity of this.world.getEntitiesWithComponents([
      RigidPropsComponent,
      InstanceRenderComponent,
    ])) {
      const field = entity.getComponent<RigidPropsComponent>(RigidPropsComponent.componentName);
      const bodies = collision.propBodies(field);
      if (!bodies) continue;
      const batches = entity.getComponent<InstanceRenderComponent>(
        InstanceRenderComponent.componentName,
      ).batches;
      const eddies = this.eddies(field.unit);
      for (let i = 0; i < bodies.length; i++) {
        const body = bodies[i];
        if (!body.isEnabled()) continue;
        if (deltaTime > 0) {
          this.blow(
            collision,
            body,
            field.kinds[field.props[i].kind],
            field.unit,
            eddies,
            deltaTime,
          );
        }
        const records = batches[field.props[i].kind].records;
        if (records.kind !== 'upload') continue;
        writePose(
          records.data,
          field.slots[i] * MESH_INSTANCE_FLOATS,
          body,
          field.drawScale(field.props[i].kind),
          this.rotation,
        );
      }
    }
  }

  // The air sources of this frame: every wake point, moving at its velocity since the last one
  private gatherWakes(deltaTime: number): void {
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
          const source = (this.sources[used++] ??= {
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
    this.sources.length = used;
  }

  // Runs each blast wave's front on, its air weakening as one over the distance once the front is
  // past its width, until it has gone its reach
  private spread(deltaTime: number): void {
    for (const wave of this.waves) {
      wave.front += wave.speed * deltaTime;
      wave.peak = wave.start * Math.min(1, wave.width / wave.front);
    }
    this.waves = this.waves.filter((wave) => wave.front - wave.width < wave.reach);
  }

  // Deals the strikes the casts have going on: a pull throws the props within its reach toward
  // its center, once; a blast sets its wave off
  private strike(collision: CollisionWorldSystem): void {
    const rapier = collision.module;
    if (!rapier) return;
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
        const center = mat4.getTranslation(this.center, this.centerOf(caster, effect.center));
        if (effect.kind === 'blast') {
          this.waves.push({
            center: vec3.clone(center),
            front: 0,
            width: effect.width * scale,
            peak: effect.peak * scale,
            start: effect.peak * scale,
            speed: effect.speed * scale,
            reach: effect.reach * scale,
          });
          continue;
        }
        const reach = new rapier.Ball(effect.radius * scale);
        for (const body of collision.propsIn(center, IDENTITY, reach, this.reached)) {
          const t = body.translation();
          vec3.set(this.point, t.x, t.y, t.z);
          vec3.lerp(this.target, this.point, center, effect.share);
          this.target[1] = this.point[1];
          throwVelocity(
            this.velocity,
            this.point,
            this.target,
            effect.flight,
            GRAVITY * body.gravityScale(),
          );
          body.setLinvel({ x: this.velocity[0], y: this.velocity[1], z: this.velocity[2] }, true);
        }
      }
    }
  }

  // Deals the sweeps: a blade whose wielder has one on hits each prop it passed through since the
  // last frame once a strike, carrying it on at the blade's velocity there
  private sweep(collision: CollisionWorldSystem, deltaTime: number): void {
    const rapier = collision.module;
    for (const entity of this.world.getEntitiesWithComponents([
      WeaponBladeComponent,
      Transform3DComponent,
    ])) {
      const blade = entity.getComponent<WeaponBladeComponent>(WeaponBladeComponent.componentName);
      const placement = entity
        .getComponent<Transform3DComponent>(Transform3DComponent.componentName)
        .getWorldMatrix(this.placement);
      const from = vec3.transformMat4(this.bladeFrom, blade.from, placement);
      const to = vec3.transformMat4(this.bladeTo, blade.to, placement);
      const shown = drawn(entity);
      const strikes = this.world.getEntityById(blade.host)?.tryGetComponent(PropStrikesComponent);
      if (rapier && shown && blade.primed && deltaTime > 0 && strikes) {
        const scale = Math.hypot(placement[0], placement[1], placement[2]);
        for (const strike of strikes.active) {
          if (strike.effect.kind !== 'sweep') continue;
          this.cut(collision, rapier, blade, scale, deltaTime, strike);
        }
      }
      blade.previous.set(from, 0);
      blade.previous.set(to, 3);
      blade.primed = shown;
    }
  }

  // One strike of a blade between its ends last frame and now (bladeFrom / bladeTo)
  private cut(
    collision: CollisionWorldSystem,
    rapier: typeof RAPIER,
    blade: WeaponBladeComponent,
    scale: number,
    deltaTime: number,
    strike: PropStrike,
  ): void {
    const effect = strike.effect;
    if (effect.kind !== 'sweep') return;
    const from = this.bladeFrom;
    const to = this.bladeTo;
    const before = blade.previous;
    const radius = blade.radius * scale;
    const length = vec3.distance(from, to);
    // The quad's diagonals cross at a right angle to it; no cross, no quad
    vec3.set(this.point, to[0] - before[0], to[1] - before[1], to[2] - before[2]);
    vec3.set(this.target, from[0] - before[3], from[1] - before[4], from[2] - before[5]);
    const flat =
      vec3.length(vec3.cross(this.air, this.point, this.target)) < FLAT_SWEEP * length * length;
    let swept: RAPIER.Shape;
    let at: Vec3 = [0, 0, 0];
    let rotation = IDENTITY;
    if (flat) {
      vec3.lerp(this.center, from, to, 0.5);
      at = [this.center[0], this.center[1], this.center[2]];
      vec3.normalize(this.point, vec3.subtract(this.point, to, from));
      quat.rotationTo(this.orientation, UP, this.point);
      rotation = {
        x: this.orientation[0],
        y: this.orientation[1],
        z: this.orientation[2],
        w: this.orientation[3],
      };
      swept = new rapier.Capsule(length / 2, radius);
    } else {
      this.hull.set(before);
      this.hull.set(from, 6);
      this.hull.set(to, 9);
      swept = new rapier.RoundConvexPolyhedron(this.hull, null, radius);
    }
    for (const body of collision.propsIn(at, rotation, swept, this.reached)) {
      if (strike.hits.has(body.handle)) continue;
      strike.hits.add(body.handle);
      const t = body.translation();
      vec3.set(this.point, t.x, t.y, t.z);
      // Where along the blade it was met, and the blade's velocity there
      vec3.subtract(this.air, to, from);
      vec3.subtract(this.target, this.point, from);
      const along = Math.min(1, Math.max(0, vec3.dot(this.target, this.air) / (length * length)));
      for (let axis = 0; axis < 3; axis++) {
        const end = before[axis] + (before[axis + 3] - before[axis]) * along;
        const now = from[axis] + (to[axis] - from[axis]) * along;
        this.velocity[axis] = (now - end) / deltaTime;
        this.offset[axis] = now - this.point[axis];
      }
      // The blade's velocity carried over, lifted, less what the prop already had; struck on its
      // side facing the blade
      const unit = body.gravityScale();
      const moving = body.linvel();
      const mass = body.mass();
      vec3.set(
        this.force,
        (this.velocity[0] * effect.transfer - moving.x) * mass,
        (this.velocity[1] * effect.transfer + effect.lift * unit - moving.y) * mass,
        (this.velocity[2] * effect.transfer - moving.z) * mass,
      );
      const reach = vec3.length(this.offset);
      const surface = Math.min(reach, radius) / Math.max(reach, 1e-6);
      body.applyImpulseAtPoint(
        { x: this.force[0], y: this.force[1], z: this.force[2] },
        {
          x: this.point[0] + this.offset[0] * surface,
          y: this.point[1] + this.offset[1] * surface,
          z: this.point[2] + this.offset[2] * surface,
        },
        true,
      );
    }
  }

  // A pull's center: the caster's world matrix, or that of the entity it spawned last
  private centerOf(caster: Entity, center: StrikeCenter): mat4 {
    let from = caster;
    if (center === 'spawned') {
      for (const spawned of this.world.getEntitiesWithComponents([
        SpawnedHostComponent,
        Transform3DComponent,
      ])) {
        const host = spawned.getComponent<SpawnedHostComponent>(SpawnedHostComponent.componentName);
        if (host.owner === caster.id && (from === caster || spawned.numericId > from.numericId)) {
          from = spawned;
        }
      }
    }
    return from
      .getComponent<Transform3DComponent>(Transform3DComponent.componentName)
      .getWorldMatrix(this.placement);
  }

  // Leaves on a prop's body the force of the air at it until the next frame
  private blow(
    collision: CollisionWorldSystem,
    body: RAPIER.RigidBody,
    kind: RigidPropKind,
    unit: number,
    eddies: Turbulence,
    deltaTime: number,
  ): void {
    // A force applied off the center leaves a torque too, which resetForces keeps
    body.resetForces(false);
    body.resetTorques(false);
    const t = body.translation();
    vec3.set(this.point, t.x, t.y, t.z);
    airAt(this.air, this.point, this.sources, this.waves, TURBULENCE, eddies, this.swirl);
    if (body.isSleeping() && vec3.length(this.air) < STILL_AIR) return;
    const v = body.linvel();
    vec3.set(this.velocity, v.x, v.y, v.z);
    // A plate in moving air looks for a surface it lies on, a chord under it
    let ground: vec3 | undefined;
    if (kind.air === 'plate' && vec3.length(this.air) >= STILL_AIR) {
      const chord = 2 * Math.max(kind.halfExtents[0], kind.halfExtents[2]) * unit;
      ground = collision.castGround(this.point, DOWN, chord)?.normal;
    }
    aeroForce(
      kind,
      quatOf(this.orientation, body.rotation()),
      this.velocity,
      this.air,
      unit,
      deltaTime,
      this.force,
      this.offset,
      this.scratch,
      ground,
    );
    const f = this.force;
    const o = this.offset;
    body.addForceAtPoint(
      { x: f[0], y: f[1], z: f[2] },
      { x: t.x + o[0], y: t.y + o[1], z: t.z + o[2] },
      // Still air is only drag on what already moves: it lets a prop come to rest and sleep
      vec3.length(this.air) >= STILL_AIR,
    );
  }

  // The turbulent field of eddies EDDY_SIZE metres across, turning over at EDDY_RATE
  private eddies(unit: number): Turbulence {
    const size = EDDY_SIZE * unit;
    const s = this.time * EDDY_RATE;
    return (out, p) =>
      vec3.set(
        out,
        this.noise(p[0] / size, p[1] / size, p[2] / size, s),
        this.noise(p[0] / size + 31.4, p[1] / size, p[2] / size, s),
        this.noise(p[0] / size, p[1] / size + 47.2, p[2] / size, s),
      );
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

// A body's pose as a MESH_INSTANCE record: the rows of its rotation matrix, scaled, and its
// translation. The record's params are the batch maker's (createRigidProps)
function writePose(
  out: Float32Array,
  offset: number,
  body: RAPIER.RigidBody,
  scale: number,
  m: mat3,
): void {
  const t = body.translation();
  const r = body.rotation();
  // Column-major: row i is m[i], m[i + 3], m[i + 6]
  mat3.multiplyScalar(m, mat3.fromQuat(m, [r.x, r.y, r.z, r.w]), scale);
  out.set([m[0], m[3], m[6], t.x], offset + MESH_INSTANCE.row0);
  out.set([m[1], m[4], m[7], t.y], offset + MESH_INSTANCE.row1);
  out.set([m[2], m[5], m[8], t.z], offset + MESH_INSTANCE.row2);
}

// Whether the entity is drawn: one with nothing to draw counts as drawn
function drawn(entity: Entity): boolean {
  return entity.tryGetComponent(MeshRenderComponent)?.visible !== false;
}
