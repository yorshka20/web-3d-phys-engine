import type RAPIER from '@dimforge/rapier3d-compat';
import { HUMAN_BONES } from '@animation/humanoid/humanoid';
import { mat3, mat4, quat, vec3 } from 'gl-matrix';
import { createNoise4D } from 'simplex-noise';
import { encodeInstanceEmission, MESH_INSTANCE, MESH_INSTANCE_FLOATS } from '@renderer/frame/types';
import { type PropCluster, radiusOf } from '../../components/physics/PropCluster';
import type { PropPile } from '../../components/physics/PropPile';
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
// A pile's props put back into the world a frame, at most: a strike on a large heap spreads its
// cost over frames
const RELEASE_BUDGET = 200;
// Metres a second: the air over a heap that lifts its top prop, and each further one a layer
// deeper; a lifted prop leaves with this share of the air's velocity, and this much upward
const LIFT_SPEED = 1.5;
const LAYER_SPEED = 0.75;
const CARRY = 0.6;
const LIFT_UP = 0.8;
// Of the props one strike lifts out of a pile, how many come back as bodies of their own; the
// rest fly without bodies (PropPile.advance), so a strike's cost does not grow with what it lifts
const LIFTED_BODIES = 16;
// Metres a second: how hard a body walking into a heap shoves what it touches aside
const SHOVE = 1.5;
// Metres a second: a leaf's fall in still air
const LEAF_FALL = 1;
// Radians: the most a plate landing on a heap leans
const LANDING_TILT = 0.3;
// Metres a second: a plate slower than this, touching something, has come to rest — on the
// ground, on a box or on another plate — and goes into its pile then rather than waiting to sleep
// (a crowd of plates lying on each other keeps waking each other, and would never sleep)
const SETTLED = 0.05;
// A cluster is held together only by what gathers it: it falls apart into the heaps the moment
// the last throw into it lands, its outermost members spreading out at this many metres a second
const SLUMP = 0.6;
// A cluster caught by another's pull streams into it from its near side: the share of the pull's
// flight its nearest members take; its farthest take all of it
const STREAM_LEAD = 0.5;
// A pile's highlight (PropPile.highlight): the tints of a prop in a heap, moving, and asleep
const IN_HEAP = encodeInstanceEmission(0.2, 0.6, 2.5);
const CLUSTERED = encodeInstanceEmission(0.3, 2.4, 0.5);
const MOVING = encodeInstanceEmission(2.5, 0.25, 0.25);
const ASLEEP = encodeInstanceEmission(2.5, 2.2, 0.2);
const FLYING = encodeInstanceEmission(1.6, 0.3, 2.5);
const UNTINTED = encodeInstanceEmission(0, 0, 0);

/**
 * The loose props (RigidPropsComponent) against the frame's final poses. The air moves with
 * every wake (WakeEmitterComponent) — each point at its own velocity this frame — and every prop
 * takes the force of the air at it (propAir: still air is drag too, which is what makes a leaf
 * flutter down), left on its body for the collision world's next steps. Each prop's pose, as the
 * world stepped it this frame, goes into its kind's instance batch.
 */
export class PropDynamicsSystem extends System {
  private readonly sources: AirSource[] = [];
  // The clusters' balls, and their handles
  private readonly balls = new Map<PropCluster, RAPIER.RigidBody>();
  private readonly ballHandles = new Set<number>();
  private readonly clustersSeen = new Set<PropCluster>();
  // A field's prop index by its body's handle
  private readonly indices = new WeakMap<readonly RAPIER.RigidBody[], Map<number, number>>();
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
  private readonly lean = quat.create();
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
    const piles = this.piles();
    this.clustersSeen.clear();
    this.strike(collision, piles);
    this.sweep(collision, piles, deltaTime);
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
      const pile = field.pile;
      if (pile && deltaTime > 0) {
        this.stir(pile, field, collision);
        this.shove(pile, field.unit);
        pile.release(RELEASE_BUDGET, (index, velocity, offset) => {
          const body = bodies[index];
          const p = pile.pose.subarray(index * 7, index * 7 + 7);
          body.setTranslation({ x: p[0], y: p[1], z: p[2] }, false);
          body.setRotation({ x: p[3], y: p[4], z: p[5], w: p[6] }, false);
          body.setEnabled(true);
          body.setLinvel(
            { x: velocity[offset], y: velocity[offset + 1], z: velocity[offset + 2] },
            true,
          );
          const spin = (4 * vec3.length(velocity.subarray(offset, offset + 3))) / field.unit;
          body.setAngvel(
            {
              x: spin * (this.random.next() - 0.5),
              y: spin * (this.random.next() - 0.5),
              z: spin * (this.random.next() - 0.5),
            },
            true,
          );
        });
        const posed = (index: number) => {
          const records = batches[field.props[index].kind].records;
          if (records.kind !== 'upload') return;
          writePosed(
            records.data,
            field.slots[index] * MESH_INSTANCE_FLOATS,
            pile.pose,
            index * 7,
            field.drawScale(index),
            this.rotation,
          );
        };
        pile.advance(deltaTime, GRAVITY * field.unit, LEAF_FALL * field.unit, posed);
        this.clump(collision, field, bodies, deltaTime, posed);
      }
      if (pile) {
        pile.moving = 0;
        pile.sleeping = 0;
      }
      for (let i = 0; i < bodies.length; i++) {
        const body = bodies[i];
        if (pile) {
          const records = batches[field.props[i].kind].records;
          if (records.kind === 'upload') {
            const tint = !pile.highlight
              ? UNTINTED
              : pile.inCluster(i)
                ? CLUSTERED
                : pile.flies(i)
                  ? FLYING
                  : pile.holds(i)
                    ? IN_HEAP
                    : body.isSleeping()
                      ? ASLEEP
                      : MOVING;
            records.data.set(
              tint,
              field.slots[i] * MESH_INSTANCE_FLOATS + MESH_INSTANCE.params + 2,
            );
          }
        }
        if (!body.isEnabled()) continue;
        if (pile) {
          if (body.isSleeping()) pile.sleeping++;
          else pile.moving++;
        }
        const kind = field.kinds[field.props[i].kind];
        if (deltaTime > 0) {
          this.blow(collision, body, kind, field.unit, eddies, deltaTime);
        }
        const settled =
          pile !== undefined &&
          kind.air === 'plate' &&
          this.settle(pile, body, kind, field, i, collision);
        const records = batches[field.props[i].kind].records;
        if (records.kind === 'upload') {
          writePose(
            records.data,
            field.slots[i] * MESH_INSTANCE_FLOATS,
            body,
            field.drawScale(i),
            this.rotation,
          );
        }
        if (settled) {
          const t = body.translation();
          const r = body.rotation();
          pile.add(i, [t.x, t.y, t.z], [r.x, r.y, r.z, r.w], this.layerOf(kind, field, i));
          body.setEnabled(false);
        }
      }
    }
    // A cluster that fell apart, or whose field went, takes its ball with it
    for (const [cluster, ball] of this.balls) {
      if (cluster.alive && this.clustersSeen.has(cluster)) continue;
      this.ballHandles.delete(ball.handle);
      collision.freeBall(ball);
      this.balls.delete(cluster);
    }
  }

  // A pile's clusters this frame: each ball made or resized to its volume and read back, taking
  // in the field's bodies and the heaps' props it meets; two that touch become one; one that has
  // lain still long enough, with nothing gathering into it, falls into the heaps. Members are
  // posed (`posed`) when the ball moved or they did.
  private clump(
    collision: CollisionWorldSystem,
    field: RigidPropsComponent,
    bodies: readonly RAPIER.RigidBody[],
    deltaTime: number,
    posed: (index: number) => void,
  ): void {
    const pile = field.pile!;
    const rapier = collision.module;
    if (!rapier) return;
    const unit = field.unit;
    const indices = this.indexOf(bodies);
    for (const cluster of [...pile.clusters]) {
      if (!cluster.alive) continue;
      this.clustersSeen.add(cluster);
      const radius = cluster.radius;
      if (radius <= 0) {
        if (pile.now > cluster.gathering) pile.dissolve(cluster);
        continue;
      }
      const mass = this.massOf(field, cluster);
      let ball = this.balls.get(cluster);
      if (!ball) {
        const p = cluster.position;
        const y = Math.max(p[1], cluster.floor + radius);
        ball = collision.createBall([p[0], y, p[2]], radius, mass, unit);
        if (!ball) continue;
        this.balls.set(cluster, ball);
        this.ballHandles.add(ball.handle);
      } else if (ball.collider(0).radius() !== radius) {
        collision.resizeBall(ball, radius, mass);
      }
      // A ball grown into the ground stands on it
      const t = ball.translation();
      if (t.y < cluster.floor + radius) {
        ball.setTranslation({ x: t.x, y: cluster.floor + radius, z: t.z }, true);
      }
      const at = ball.translation();
      const r = ball.rotation();
      const v = ball.linvel();
      vec3.set(cluster.position, at.x, at.y, at.z);
      quat.set(cluster.rotation, r.x, r.y, r.z, r.w);
      vec3.set(cluster.velocity, v.x, v.y, v.z);
      const ground = collision.castGround([at.x, at.y, at.z], DOWN, radius + 4 * unit);
      if (ground) cluster.floor = ground.point[1];
      // The field's plates it meets join it
      const reach = new rapier.Ball(cluster.radius + this.reachOf(field));
      for (const body of collision.propsIn([at.x, at.y, at.z], IDENTITY, reach, this.reached)) {
        const index = indices.get(body.handle);
        if (index === undefined || !body.isEnabled()) continue;
        const kind = field.kinds[field.props[index].kind];
        if (kind.air !== 'plate') continue;
        const bt = body.translation();
        const br = body.rotation();
        pile.join(
          cluster,
          index,
          [bt.x, bt.y, bt.z],
          [br.x, br.y, br.z, br.w],
          this.layerOf(kind, field, index),
        );
        body.setEnabled(false);
      }
      pile.take(cluster);
      if (pile.now >= cluster.gathering) {
        pile.collapse(cluster, SLUMP * unit, unit);
        continue;
      }
    }
    // Clusters that touch become one, the smaller going into the larger
    const clusters = pile.clusters;
    for (let a = 0; a < clusters.length; a++) {
      for (let b = a + 1; b < clusters.length; b++) {
        const one = clusters[a];
        const other = clusters[b];
        if (vec3.distance(one.position, other.position) >= one.radius + other.radius) continue;
        if (one.volume >= other.volume) pile.merge(one, other);
        else pile.merge(other, one);
        a = -1;
        break;
      }
    }
    for (const cluster of pile.clusters) {
      const ball = this.balls.get(cluster);
      if (cluster.dirty || (ball && !ball.isSleeping())) pile.carry(cluster, posed);
    }
  }

  // A cluster's mass: its members'
  private massOf(field: RigidPropsComponent, cluster: PropCluster): number {
    let mass = 0;
    for (const index of cluster.members) {
      const prop = field.props[index];
      mass += field.kinds[prop.kind].mass * (prop.scale ?? 1) ** 3;
    }
    return Math.max(mass, 1e-6);
  }

  // How far from a cluster's surface a plate's center can be and still touch it: half its length
  private reachOf(field: RigidPropsComponent): number {
    let reach = 0;
    for (const kind of field.kinds)
      reach = Math.max(reach, kind.halfExtents[0], kind.halfExtents[2]);
    return reach * field.unit;
  }

  // The height a typical plate of a field adds to its heap
  private typicalLayer(field: RigidPropsComponent): number {
    const kind = field.kinds[field.props[0]?.kind ?? 0];
    return 2 * kind.halfExtents[1] * field.unit * (field.pile?.bulk ?? 1);
  }

  private indexOf(bodies: readonly RAPIER.RigidBody[]): Map<number, number> {
    let map = this.indices.get(bodies);
    if (!map) {
      map = new Map(bodies.map((body, i) => [body.handle, i]));
      this.indices.set(bodies, map);
    }
    return map;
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
  private strike(collision: CollisionWorldSystem, piles: readonly RigidPropsComponent[]): void {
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
        const radius = effect.radius * scale;
        const reach = new rapier.Ball(radius);
        const bodiesIn = collision.propsIn(center, IDENTITY, reach, this.reached);
        // A field that heaps its plates gathers them into a cluster at the center
        const gathers = new Map<RigidPropsComponent, Gathering>();
        for (const field of piles) {
          gathers.set(
            field,
            this.gather(collision, field, center, radius, bodiesIn, effect.flight),
          );
        }
        for (const body of bodiesIn) {
          // A cluster is not thrown whole: it streams in (below)
          if (this.ballHandles.has(body.handle)) continue;
          const t = body.translation();
          vec3.set(this.point, t.x, t.y, t.z);
          const gathering = this.gatheringOf(gathers, collision, body);
          if (gathering) {
            gathering.aim(this.target, this.point);
          } else {
            vec3.lerp(this.target, this.point, center, effect.share);
            this.target[1] = this.point[1];
          }
          throwVelocity(
            this.velocity,
            this.point,
            this.target,
            effect.flight,
            GRAVITY * body.gravityScale(),
          );
          body.setLinvel({ x: this.velocity[0], y: this.velocity[1], z: this.velocity[2] }, true);
        }
        for (const field of piles) {
          const gathering = gathers.get(field)!;
          const pile = field.pile!;
          // Another cluster within reach flows in from its surface: every member leaves this
          // frame, aimed like the heaps' props, but those facing the center arrive first and the
          // far side last, so the ball draws out into a stream rather than flying as one
          for (const cluster of [...pile.clusters]) {
            if (cluster === gathering.cluster) continue;
            const c = cluster.position;
            const size = cluster.radius;
            const toward = vec3.normalize(this.offset, [center[0] - c[0], 0, center[2] - c[2]]);
            if (Math.hypot(center[0] - c[0], center[2] - c[2]) > radius + size) continue;
            const arrive = (position: Vec3) => {
              const ahead = (position[0] - c[0]) * toward[0] + (position[2] - c[2]) * toward[2];
              const behind = size > 0 ? (size - ahead) / (2 * size) : 1;
              return effect.flight * (STREAM_LEAD + (1 - STREAM_LEAD) * behind);
            };
            pile.strip(
              cluster,
              () => true,
              (out, offset, position) => {
                vec3.set(this.point, position[0], position[1], position[2]);
                gathering.aim(this.target, this.point);
                throwVelocity(
                  this.velocity,
                  this.point,
                  this.target,
                  arrive(position),
                  GRAVITY * field.unit,
                );
                out.set(this.velocity, offset);
              },
              { individual: 0, into: gathering.cluster, arrive },
              field.unit,
            );
          }
          field.pile!.lift(
            center,
            radius,
            (top) => (Math.hypot(top[0] - center[0], top[2] - center[2]) <= radius ? Infinity : 0),
            (out, offset, position) => {
              vec3.copy(this.point, position);
              gathering.aim(this.target, this.point);
              throwVelocity(
                this.velocity,
                this.point,
                this.target,
                effect.flight,
                GRAVITY * field.unit,
              );
              out.set(this.velocity, offset);
            },
            { individual: 0, into: gathering.cluster, arrive: effect.flight },
            field.unit,
          );
        }
      }
    }
  }

  /**
   * A pull's gathering in a field that heaps its plates: the cluster nearest the center within
   * reach, or a new one on the ground under it, kept gathering until the throw lands; and where
   * each prop thrown at it is aimed: its surface, as big as it will be with everything the pull
   * brings in, on the side the prop comes from.
   */
  private gather(
    collision: CollisionWorldSystem,
    field: RigidPropsComponent,
    center: vec3,
    radius: number,
    bodiesIn: readonly RAPIER.RigidBody[],
    flight: number,
  ): Gathering {
    const pile = field.pile!;
    let cluster: PropCluster | undefined;
    let nearest = radius;
    for (const one of pile.clusters) {
      const d = Math.hypot(one.position[0] - center[0], one.position[2] - center[2]);
      if (d <= nearest) {
        nearest = d;
        cluster = one;
      }
    }
    if (!cluster) {
      const up: Vec3 = [center[0], center[1] + radius, center[2]];
      const floor = collision.castGround(up, DOWN, 4 * radius)?.point[1] ?? center[1];
      cluster = pile.gather([center[0], floor, center[2]], floor, 0);
    }
    cluster.gathering = pile.now + flight;
    const indices = this.indexOf(collision.propBodies(field) ?? []);
    let coming = pile.countIn(center as unknown as Vec3, radius);
    for (const body of bodiesIn) if (indices.has(body.handle)) coming++;
    for (const other of pile.clusters) {
      const d = Math.hypot(other.position[0] - center[0], other.position[2] - center[2]);
      if (other !== cluster && d <= radius + other.radius) coming += other.members.length;
    }
    const size = radiusOf(cluster.volume + coming * pile.volumeOf(this.typicalLayer(field)));
    // A cluster still to be filled stands where its ball will, on the ground
    if (cluster.members.length === 0) cluster.position[1] = cluster.floor + size;
    const at = cluster;
    const random = this.random;
    return {
      cluster,
      field,
      // A point of the ball it will be, on the prop's side of it: uniformly through its volume
      // (a share of the radius the cube root of a uniform draw), so what arrives fills it
      aim: (out, from) => {
        const dx = from[0] - at.position[0];
        const dz = from[2] - at.position[2];
        const across = Math.hypot(dx, dz) || 1;
        const rise = 2 * random.next() - 1;
        const flat = Math.sqrt(1 - rise * rise);
        const turn = (random.next() - 0.5) * Math.PI;
        const cos = Math.cos(turn);
        const sin = Math.sin(turn);
        const hx = (dx * cos - dz * sin) / across;
        const hz = (dx * sin + dz * cos) / across;
        const r = size * Math.cbrt(random.next());
        vec3.set(
          out,
          at.position[0] + hx * flat * r,
          at.floor + size + rise * r,
          at.position[2] + hz * flat * r,
        );
      },
    };
  }

  // The gathering a thrown body is aimed at: its field's, if its field heaps its plates
  private gatheringOf(
    gathers: Map<RigidPropsComponent, Gathering>,
    collision: CollisionWorldSystem,
    body: RAPIER.RigidBody,
  ): Gathering | undefined {
    for (const gathering of gathers.values()) {
      const bodies = collision.propBodies(gathering.field);
      if (bodies && this.indexOf(bodies).has(body.handle)) return gathering;
    }
    return undefined;
  }

  // Deals the sweeps: a blade whose wielder has one on hits each prop it passed through since the
  // last frame once a strike, carrying it on at the blade's velocity there
  private sweep(
    collision: CollisionWorldSystem,
    piles: readonly RigidPropsComponent[],
    deltaTime: number,
  ): void {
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
          this.cut(collision, piles, rapier, blade, scale, deltaTime, strike);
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
    piles: readonly RigidPropsComponent[],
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
      // A blade cuts through a cluster rather than batting it away (below)
      if (strike.hits.has(body.handle) || this.ballHandles.has(body.handle)) continue;
      strike.hits.add(body.handle);
      const t = body.translation();
      vec3.set(this.point, t.x, t.y, t.z);
      this.bladeAt(this.point, before, length, deltaTime);
      vec3.subtract(this.offset, this.target, this.point);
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
    if (piles.length === 0) return;
    // The heaps under the swept shape: each column it reaches loses what is above the deepest
    // prop in it, at the blade's velocity where each was
    const reach = vec3.create();
    for (let corner = 0; corner < 4; corner++) {
      const p = corner < 2 ? before.subarray(corner * 3, corner * 3 + 3) : corner === 2 ? from : to;
      vec3.scaleAndAdd(reach, reach, p, 0.25);
    }
    let bound = 0;
    for (const p of [before.subarray(0, 3), before.subarray(3, 6), from, to]) {
      bound = Math.max(bound, vec3.distance(reach, p));
    }
    const center: Vec3 = [reach[0], reach[1], reach[2]];
    const inside = (p: Vec3) =>
      swept.containsPoint({ x: at[0], y: at[1], z: at[2] }, rotation, {
        x: p[0],
        y: p[1],
        z: p[2],
      });
    for (const field of piles) {
      const pile = field.pile!;
      const struck = (out: Float32Array, offset: number, position: Vec3) => {
        vec3.copy(this.point, position);
        this.bladeAt(this.point, before, length, deltaTime);
        out[offset] = this.velocity[0] * effect.transfer;
        out[offset + 1] = this.velocity[1] * effect.transfer + effect.lift * field.unit;
        out[offset + 2] = this.velocity[2] * effect.transfer;
      };
      for (const cluster of [...pile.clusters]) {
        if (vec3.distance(cluster.position, reach) >= cluster.radius + bound + radius) continue;
        pile.strip(cluster, inside, struck, { individual: LIFTED_BODIES }, field.unit);
      }
      pile.lift(
        center,
        bound + radius,
        (_, below) => {
          let deepest = -1;
          for (let k = 0, p = below(0); p; p = below(++k)) {
            if (inside(p)) deepest = k;
          }
          return deepest + 1;
        },
        struck,
        { individual: LIFTED_BODIES },
        field.unit,
      );
    }
  }

  // Where along the blade (bladeFrom / bladeTo, `before` last frame) a point was met: the blade's
  // point there into target, its velocity there into velocity
  private bladeAt(point: vec3, before: Float32Array, length: number, deltaTime: number): void {
    const from = this.bladeFrom;
    const to = this.bladeTo;
    vec3.subtract(this.air, to, from);
    vec3.subtract(this.target, point, from);
    const along = Math.min(1, Math.max(0, vec3.dot(this.target, this.air) / (length * length)));
    for (let axis = 0; axis < 3; axis++) {
      const end = before[axis] + (before[axis + 3] - before[axis]) * along;
      const now = from[axis] + (to[axis] - from[axis]) * along;
      this.velocity[axis] = (now - end) / deltaTime;
      this.target[axis] = now;
    }
  }

  // The fields whose plates come to rest in heaps
  private piles(): RigidPropsComponent[] {
    return this.world
      .getEntitiesWithComponents([RigidPropsComponent])
      .map((entity) => entity.getComponent<RigidPropsComponent>(RigidPropsComponent.componentName))
      .filter((field) => field.pile !== undefined);
  }

  // The air over a pile's heaps lifts their top props, and strips its clusters' outer shells
  // and pushes their balls: the faster, the more layers
  private stir(pile: PropPile, field: RigidPropsComponent, collision: CollisionWorldSystem): void {
    const unit = field.unit;
    const lift = LIFT_SPEED * unit;
    if (this.waves.length === 0 && !this.sources.some((s) => vec3.length(s.velocity) >= lift)) {
      return;
    }
    const none = () => vec3.zero(this.swirl);
    const layer = this.typicalLayer(field);
    for (const cluster of [...pile.clusters]) {
      const speed = vec3.length(
        airAt(
          this.air,
          cluster.position as unknown as Vec3,
          this.sources,
          this.waves,
          0,
          none,
          this.swirl,
        ),
      );
      if (speed < lift) continue;
      const ball = this.balls.get(cluster);
      if (ball) {
        const v = ball.linvel();
        const mass = ball.mass();
        ball.applyImpulse(
          {
            x: (this.air[0] * CARRY - v.x) * mass,
            y: Math.max(0, this.air[1] * CARRY - v.y) * mass,
            z: (this.air[2] * CARRY - v.z) * mass,
          },
          true,
        );
      }
      const depth = (1 + Math.floor((speed - lift) / (LAYER_SPEED * unit))) * layer;
      pile.strip(
        cluster,
        (_, inward) => inward < depth,
        (out, offset, position) => this.carried(out, offset, position, none, unit),
        { individual: LIFTED_BODIES },
        unit,
      );
    }
    pile.lift(
      [0, 0, 0],
      Infinity,
      (top) => {
        const speed = vec3.length(
          airAt(this.air, top, this.sources, this.waves, 0, none, this.swirl),
        );
        return speed < lift ? 0 : 1 + Math.floor((speed - lift) / (LAYER_SPEED * unit));
      },
      (out, offset, position) => this.carried(out, offset, position, none, unit),
      { individual: LIFTED_BODIES },
      unit,
    );
  }

  // The velocity the air at `position` gives a prop it lifts
  private carried(
    out: Float32Array,
    offset: number,
    position: Vec3,
    none: () => vec3,
    unit: number,
  ): void {
    airAt(this.air, position, this.sources, this.waves, 0, none, this.swirl);
    out[offset] = this.air[0] * CARRY;
    out[offset + 1] = Math.max(0, this.air[1]) * CARRY + LIFT_UP * unit;
    out[offset + 2] = this.air[2] * CARRY;
  }

  // What moves the air also takes up room: a heap's props inside a wake's sphere (a foot, the
  // body about the hips) are knocked out of it, with everything above them in their column, at
  // the wake's velocity and shoved aside from its center
  private shove(pile: PropPile, unit: number): void {
    for (const source of this.sources) {
      const center = source.center;
      const radius = source.radius;
      const shoved = (out: Float32Array, offset: number, position: Vec3) => {
        const dx = position[0] - center[0];
        const dz = position[2] - center[2];
        const across = Math.hypot(dx, dz) || 1;
        out[offset] = source.velocity[0] + (dx / across) * SHOVE * unit;
        out[offset + 1] = Math.max(0, source.velocity[1]) + LIFT_UP * unit;
        out[offset + 2] = source.velocity[2] + (dz / across) * SHOVE * unit;
      };
      for (const cluster of [...pile.clusters]) {
        if (vec3.distance(cluster.position, center) >= cluster.radius + radius) continue;
        pile.strip(
          cluster,
          (position) => vec3.distance(position, center) < radius,
          shoved,
          { individual: LIFTED_BODIES },
          unit,
        );
      }
      pile.lift(
        [center[0], center[1], center[2]],
        radius,
        (_, below) => {
          let deepest = -1;
          for (let k = 0, p = below(0); p; p = below(++k)) {
            if (vec3.distance(p, center) < radius) deepest = k;
          }
          return deepest + 1;
        },
        shoved,
        { individual: LIFTED_BODIES },
        unit,
      );
    }
  }

  // Whether a plate comes to rest in its pile now: asleep where it lies, or falling onto a heap's
  // top, where it is laid down flat but for a lean
  private settle(
    pile: PropPile,
    body: RAPIER.RigidBody,
    kind: RigidPropKind,
    field: RigidPropsComponent,
    index: number,
    collision: CollisionWorldSystem,
  ): boolean {
    if (body.isSleeping()) return true;
    const v = body.linvel();
    if (Math.hypot(v.x, v.y, v.z) < SETTLED * field.unit && collision.touching(body)) return true;
    const t = body.translation();
    const half = this.layerOf(kind, field, index) / 2;
    const top = pile.topAt(t.x, t.z);
    if (top === undefined || t.y - half > top || body.linvel().y > 0) return false;
    const r = body.rotation();
    quatOf(this.orientation, r);
    vec3.transformQuat(this.point, UP, this.orientation);
    // Face up or down, whichever it is nearer
    const facing = this.point[1] >= 0 ? UP : DOWN;
    quat.rotationTo(this.lean, this.point, facing);
    quat.multiply(this.orientation, this.lean, this.orientation);
    quat.setAxisAngle(
      this.lean,
      vec3.normalize(this.offset, [this.random.next() - 0.5, 0, this.random.next() - 0.5]),
      LANDING_TILT * this.random.next(),
    );
    quat.multiply(this.orientation, this.lean, this.orientation);
    const [x, y, z, w] = this.orientation;
    body.setRotation({ x, y, z, w }, false);
    body.setTranslation({ x: t.x, y: top + half, z: t.z }, false);
    return true;
  }

  // The height a plate adds to its heap
  private layerOf(kind: RigidPropKind, field: RigidPropsComponent, index: number): number {
    const bulk = field.pile?.bulk ?? 1;
    return 2 * kind.halfExtents[1] * field.unit * (field.props[index].scale ?? 1) * bulk;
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

// A pull's cluster in one field, and where a prop thrown at it is aimed
interface Gathering {
  cluster: PropCluster;
  field: RigidPropsComponent;
  aim(out: vec3, from: vec3): void;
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
  POSE.set([t.x, t.y, t.z, r.x, r.y, r.z, r.w]);
  writePosed(out, offset, POSE, 0, scale, m);
}

const POSE = new Float32Array(7);

// A pose (position, then quaternion) as a MESH_INSTANCE record, as writePose
function writePosed(
  out: Float32Array,
  offset: number,
  pose: Float32Array,
  at: number,
  scale: number,
  m: mat3,
): void {
  // Column-major: row i is m[i], m[i + 3], m[i + 6]
  mat3.multiplyScalar(
    m,
    mat3.fromQuat(m, [pose[at + 3], pose[at + 4], pose[at + 5], pose[at + 6]]),
    scale,
  );
  out.set([m[0], m[3], m[6], pose[at]], offset + MESH_INSTANCE.row0);
  out.set([m[1], m[4], m[7], pose[at + 1]], offset + MESH_INSTANCE.row1);
  out.set([m[2], m[5], m[8], pose[at + 2]], offset + MESH_INSTANCE.row2);
}

// Whether the entity is drawn: one with nothing to draw counts as drawn
function drawn(entity: Entity): boolean {
  return entity.tryGetComponent(MeshRenderComponent)?.visible !== false;
}
