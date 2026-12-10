import type RAPIER from '@dimforge/rapier3d-compat';
import { mat3, quat, vec3 } from 'gl-matrix';
import { encodeInstanceEmission, MESH_INSTANCE, MESH_INSTANCE_FLOATS } from '@renderer/frame/types';
import { type PropCluster, radiusOf } from '../../components/physics/PropCluster';
import type { PropPile } from '../../components/physics/PropPile';
import {
  type RigidPropKind,
  RigidPropsComponent,
} from '../../components/physics/RigidPropsComponent';
import { InstanceRenderComponent } from '../../components/rendering/InstanceRenderComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import { System } from '../../core/ecs/System';
import type { Vec3 } from '../../types/types';
import { ParticleRandom } from '../rendering/particles/random';
import { CollisionWorldSystem, GRAVITY } from './CollisionWorldSystem';
import {
  type PropActions,
  PropActionSystem,
  type PropPull,
  type PropSweep,
} from './PropActionSystem';
import { quatOf, throwVelocity } from './propAir';
import { writePosed } from './propPose';

const DOWN: Vec3 = [0, -1, 0];
const UP: Vec3 = [0, 1, 0];
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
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
// the last throw into it lands, its members sliding down the heap's slope at this many metres a
// second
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
 * The aggregates of the prop fields that heap their plates (RigidPropsComponent.pile): a plate
 * that comes to rest goes into its pile's heaps, and what acts on the props this frame
 * (PropActions) lifts the heaps and strips the clusters, the pile flying what it lifts without
 * bodies or putting it back into the world as bodies. Each cluster rolls as one ball in the
 * collision world. The props' bodies themselves are PropDynamicsSystem's.
 */
export class PropPileSystem extends System {
  // The clusters' balls
  private readonly balls = new Map<PropCluster, RAPIER.RigidBody>();
  private readonly clustersSeen = new Set<PropCluster>();
  private readonly reached: RAPIER.RigidBody[] = [];
  private readonly random = new ParticleRandom(0x9e1e);

  private readonly rotation = mat3.create();
  private readonly orientation = quat.create();
  private readonly point = vec3.create();
  private readonly target = vec3.create();
  private readonly air = vec3.create();
  private readonly swirl = vec3.create();
  private readonly velocity = vec3.create();
  private readonly offset = vec3.create();
  private readonly lean = quat.create();

  constructor() {
    super('PropPileSystem', SystemPriorities.PROP_PILES, 'render');
  }

  update(deltaTime: number): void {
    const collision = this.world.getSystem<CollisionWorldSystem>(
      CollisionWorldSystem.systemName,
      this.priority,
    );
    const actions = this.world.getSystem<PropActionSystem>(
      PropActionSystem.systemName,
      this.priority,
    )?.actions;
    if (!collision || !actions) return;
    this.clustersSeen.clear();
    for (const entity of this.world.getEntitiesWithComponents([
      RigidPropsComponent,
      InstanceRenderComponent,
    ])) {
      const field = entity.getComponent<RigidPropsComponent>(RigidPropsComponent.componentName);
      const pile = field.pile;
      const bodies = collision.propBodies(field);
      if (!pile || !bodies) continue;
      const batches = entity.getComponent<InstanceRenderComponent>(
        InstanceRenderComponent.componentName,
      ).batches;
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
      this.settleAll(collision, field, pile, bodies, posed);
      for (const pull of actions.pulls) this.pull(collision, field, pile, pull);
      for (const sweep of actions.sweeps) this.cut(field, pile, sweep);
      if (deltaTime > 0) {
        this.stir(actions, pile, field);
        this.shove(actions, pile, field.unit);
        this.release(pile, field, bodies);
        pile.advance(deltaTime, GRAVITY * field.unit, LEAF_FALL * field.unit, posed);
        this.clump(collision, field, posed);
      }
      this.count(pile, field, bodies, batches);
    }
    // A cluster that fell apart, or whose field went, takes its ball with it
    for (const [cluster, ball] of this.balls) {
      if (cluster.alive && this.clustersSeen.has(cluster)) continue;
      collision.freeBall(ball);
      this.balls.delete(cluster);
    }
  }

  // The field's plates that have come to rest go into its pile
  private settleAll(
    collision: CollisionWorldSystem,
    field: RigidPropsComponent,
    pile: PropPile,
    bodies: readonly RAPIER.RigidBody[],
    posed: (index: number) => void,
  ): void {
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i];
      const kind = field.kinds[field.props[i].kind];
      if (!body.isEnabled() || kind.air !== 'plate') continue;
      if (!this.settle(pile, body, kind, field, i, collision)) continue;
      const t = body.translation();
      const r = body.rotation();
      pile.add(i, [t.x, t.y, t.z], [r.x, r.y, r.z, r.w], this.layerOf(kind, field, i));
      body.setEnabled(false);
      posed(i);
    }
  }

  // The props the pile lifted to come back as bodies, at their poses and velocities
  private release(
    pile: PropPile,
    field: RigidPropsComponent,
    bodies: readonly RAPIER.RigidBody[],
  ): void {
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
  }

  // The pile's readouts (moving and sleeping bodies) and, with its highlight on, each prop's tint
  private count(
    pile: PropPile,
    field: RigidPropsComponent,
    bodies: readonly RAPIER.RigidBody[],
    batches: InstanceRenderComponent['batches'],
  ): void {
    pile.moving = 0;
    pile.sleeping = 0;
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i];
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
        records.data.set(tint, field.slots[i] * MESH_INSTANCE_FLOATS + MESH_INSTANCE.params + 2);
      }
      if (!body.isEnabled()) continue;
      if (body.isSleeping()) pile.sleeping++;
      else pile.moving++;
    }
  }

  // A pile's clusters this frame: each ball made or resized to its volume and read back, taking
  // in the field's bodies and the heaps' props it meets; two that touch become one; one that has
  // lain still long enough, with nothing gathering into it, falls into the heaps. Members are
  // posed (`posed`) when the ball moved or they did.
  private clump(
    collision: CollisionWorldSystem,
    field: RigidPropsComponent,
    posed: (index: number) => void,
  ): void {
    const pile = field.pile!;
    const rapier = collision.module;
    if (!rapier) return;
    const unit = field.unit;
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
        const owner = collision.propOf(body);
        if (owner?.field !== field || !body.isEnabled()) continue;
        const index = owner.index;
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
        pile.collapse(cluster, SLUMP * unit, GRAVITY * unit);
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

  // The height a plate adds to its heap
  private layerOf(kind: RigidPropKind, field: RigidPropsComponent, index: number): number {
    const bulk = field.pile?.bulk ?? 1;
    return 2 * kind.halfExtents[1] * field.unit * (field.props[index].scale ?? 1) * bulk;
  }

  // A pull in a field that heaps its plates gathers them into a cluster at its center: the
  // field's bodies within reach are thrown at it, another cluster within reach streams into it
  // and the heaps within reach lift into it
  private pull(
    collision: CollisionWorldSystem,
    field: RigidPropsComponent,
    pile: PropPile,
    pull: PropPull,
  ): void {
    const rapier = collision.module;
    if (!rapier) return;
    const { center, radius, flight } = pull;
    const bodies = collision
      .propsIn(center, IDENTITY, new rapier.Ball(radius), this.reached)
      .filter((body) => collision.propOf(body)?.field === field);
    const gathering = this.gather(collision, field, center, radius, bodies.length, flight);
    for (const body of bodies) {
      const t = body.translation();
      vec3.set(this.point, t.x, t.y, t.z);
      gathering.aim(this.target, this.point);
      throwVelocity(this.velocity, this.point, this.target, flight, GRAVITY * body.gravityScale());
      body.setLinvel({ x: this.velocity[0], y: this.velocity[1], z: this.velocity[2] }, true);
    }
    // Another cluster within reach flows in from its surface: every member leaves this frame,
    // aimed like the heaps' props, but those facing the center arrive first and the far side
    // last, so the ball draws out into a stream rather than flying as one
    for (const cluster of [...pile.clusters]) {
      if (cluster === gathering.cluster) continue;
      const c = cluster.position;
      const size = cluster.radius;
      const toward = vec3.normalize(this.offset, [center[0] - c[0], 0, center[2] - c[2]]);
      if (Math.hypot(center[0] - c[0], center[2] - c[2]) > radius + size) continue;
      const arrive = (position: Vec3) => {
        const ahead = (position[0] - c[0]) * toward[0] + (position[2] - c[2]) * toward[2];
        const behind = size > 0 ? (size - ahead) / (2 * size) : 1;
        return flight * (STREAM_LEAD + (1 - STREAM_LEAD) * behind);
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
    pile.lift(
      center,
      radius,
      (top) => (Math.hypot(top[0] - center[0], top[2] - center[2]) <= radius ? Infinity : 0),
      (out, offset, position) => {
        vec3.copy(this.point, position);
        gathering.aim(this.target, this.point);
        throwVelocity(this.velocity, this.point, this.target, flight, GRAVITY * field.unit);
        out.set(this.velocity, offset);
      },
      { individual: 0, into: gathering.cluster, arrive: flight },
      field.unit,
    );
  }

  /**
   * A pull's gathering: the cluster nearest the center within reach, or a new one on the ground
   * under it, kept gathering until the throw lands; and where each prop thrown at it is aimed:
   * its surface, as big as it will be with everything the pull brings in (`thrown` of the
   * field's bodies among it), on the side the prop comes from.
   */
  private gather(
    collision: CollisionWorldSystem,
    field: RigidPropsComponent,
    center: vec3,
    radius: number,
    thrown: number,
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
    let coming = pile.countIn(center as unknown as Vec3, radius) + thrown;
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

  // A sweep through the pile: the clusters it reaches lose what it passes through, the heaps
  // under it each column's props above the deepest it reaches, at the blade's velocity where each
  // was
  private cut(field: RigidPropsComponent, pile: PropPile, sweep: PropSweep): void {
    const { effect, inside, center, bound, radius } = sweep;
    const struck = (out: Float32Array, offset: number, position: Vec3) => {
      vec3.copy(this.point, position);
      sweep.bladeAt(this.point, this.target, this.velocity);
      out[offset] = this.velocity[0] * effect.transfer;
      out[offset + 1] = this.velocity[1] * effect.transfer + effect.lift * field.unit;
      out[offset + 2] = this.velocity[2] * effect.transfer;
    };
    for (const cluster of [...pile.clusters]) {
      if (vec3.distance(cluster.position, center) >= cluster.radius + bound + radius) continue;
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

  // The air over a pile's heaps lifts their top props, and strips its clusters' outer shells
  // and pushes their balls: the faster, the more layers
  private stir(actions: PropActions, pile: PropPile, field: RigidPropsComponent): void {
    const unit = field.unit;
    const lift = LIFT_SPEED * unit;
    if (
      actions.waves.length === 0 &&
      !actions.sources.some((s) => vec3.length(s.velocity) >= lift)
    ) {
      return;
    }
    const none = () => vec3.zero(this.swirl);
    const layer = this.typicalLayer(field);
    const carried = (out: Float32Array, offset: number, position: Vec3) => {
      actions.air(this.air, position, 0, none, this.swirl);
      out[offset] = this.air[0] * CARRY;
      out[offset + 1] = Math.max(0, this.air[1]) * CARRY + LIFT_UP * unit;
      out[offset + 2] = this.air[2] * CARRY;
    };
    for (const cluster of [...pile.clusters]) {
      const speed = vec3.length(actions.air(this.air, cluster.position, 0, none, this.swirl));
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
        carried,
        { individual: LIFTED_BODIES },
        unit,
      );
    }
    pile.lift(
      [0, 0, 0],
      Infinity,
      (top) => {
        const speed = vec3.length(actions.air(this.air, top, 0, none, this.swirl));
        return speed < lift ? 0 : 1 + Math.floor((speed - lift) / (LAYER_SPEED * unit));
      },
      carried,
      { individual: LIFTED_BODIES },
      unit,
    );
  }

  // What moves the air also takes up room: a heap's props inside a wake's sphere (a foot, the
  // body about the hips) are knocked out of it, with everything above them in their column, at
  // the wake's velocity and shoved aside from its center
  private shove(actions: PropActions, pile: PropPile, unit: number): void {
    for (const source of actions.sources) {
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

  // Whether a plate at `t` lies on the static ground or on the heap there (`top`): within its own
  // half length of either, as far as one leaning on it stands
  private onGround(
    collision: CollisionWorldSystem,
    kind: RigidPropKind,
    field: RigidPropsComponent,
    t: { x: number; y: number; z: number },
    top: number | undefined,
  ): boolean {
    const reach = Math.max(kind.halfExtents[0], kind.halfExtents[2]) * field.unit;
    if (top !== undefined && t.y - top <= reach) return true;
    return collision.castGround([t.x, t.y, t.z], DOWN, reach) !== undefined;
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
    const t = body.translation();
    const half = this.layerOf(kind, field, index) / 2;
    const top = pile.topAt(t.x, t.z);
    const v = body.linvel();
    const resting =
      body.isSleeping() ||
      (Math.hypot(v.x, v.y, v.z) < SETTLED * field.unit && collision.touching(body));
    // A heap stands on the ground and nothing else: what lies on a box or a character would be
    // left in the air when that moves away, so it rests in a heap only on the ground or a heap
    if (resting) return this.onGround(collision, kind, field, t, top);
    if (top === undefined || t.y - half > top || v.y > 0) return false;
    quatOf(this.orientation, body.rotation());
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
}

// A pull's cluster in one field, and where a prop thrown at it is aimed
interface Gathering {
  cluster: PropCluster;
  aim(out: vec3, from: vec3): void;
}
