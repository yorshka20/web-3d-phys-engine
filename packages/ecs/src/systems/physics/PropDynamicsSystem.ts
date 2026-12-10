import type RAPIER from '@dimforge/rapier3d-compat';
import { mat3, quat, vec3 } from 'gl-matrix';
import { MESH_INSTANCE_FLOATS } from '@renderer/frame/types';
import {
  type RigidPropKind,
  RigidPropsComponent,
} from '../../components/physics/RigidPropsComponent';
import { InstanceRenderComponent } from '../../components/rendering/InstanceRenderComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import type { Vec3 } from '../../types/types';
import { System } from '../../core/ecs/System';
import { CollisionWorldSystem, GRAVITY } from './CollisionWorldSystem';
import {
  type PropActions,
  PropActionSystem,
  type PropPull,
  type PropSweep,
} from './PropActionSystem';
import { aeroForce, quatOf, throwVelocity, type Turbulence } from './propAir';
import { writePose } from './propPose';

// How strongly a wake swirls, as a share of its speed
const TURBULENCE = 0.6;
// Air slower than this (world units a second) leaves a resting prop asleep
const STILL_AIR = 1e-3;
const DOWN: Vec3 = [0, -1, 0];
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };

/**
 * The loose props' bodies (RigidPropsComponent) against what acts on them this frame
 * (PropActions): every body takes the force of the air at it (propAir: still air is drag too,
 * which is what makes a leaf flutter down), left on its body for the collision world's next
 * steps; a pull throws the bodies within its reach toward its center, a sweeping blade carries
 * each body it passes through along. Each body's pose, as the world stepped it this frame, goes
 * into its kind's instance batch. A field that heaps its plates is pulled by PropPileSystem,
 * which also holds the props of its heaps and clusters.
 */
export class PropDynamicsSystem extends System {
  private readonly reached: RAPIER.RigidBody[] = [];

  private readonly rotation = mat3.create();
  private readonly orientation = quat.create();
  private readonly pose = new Float32Array(7);
  private readonly point = vec3.create();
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
    const actions = this.world.getSystem<PropActionSystem>(
      PropActionSystem.systemName,
      this.priority,
    )?.actions;
    if (!collision || !actions) return;
    for (const pull of actions.pulls) this.pull(collision, pull);
    for (const sweep of actions.sweeps) this.cut(collision, sweep, deltaTime);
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
      const eddies = actions.eddies(field.unit);
      for (let i = 0; i < bodies.length; i++) {
        const body = bodies[i];
        if (!body.isEnabled()) continue;
        const kind = field.kinds[field.props[i].kind];
        if (deltaTime > 0) this.blow(collision, actions, body, kind, field.unit, eddies, deltaTime);
        const records = batches[field.props[i].kind].records;
        if (records.kind === 'upload') {
          writePose(
            records.data,
            field.slots[i] * MESH_INSTANCE_FLOATS,
            body,
            field.drawScale(i),
            this.rotation,
            this.pose,
          );
        }
      }
    }
  }

  // A pull throws the bodies within its reach `share` of the way toward its center, landing after
  // its flight
  private pull(collision: CollisionWorldSystem, pull: PropPull): void {
    const rapier = collision.module;
    if (!rapier) return;
    const { center, radius, share, flight } = pull;
    for (const body of collision.propsIn(center, IDENTITY, new rapier.Ball(radius), this.reached)) {
      const owner = collision.propOf(body);
      if (!owner || owner.field.pile) continue;
      const t = body.translation();
      vec3.set(this.point, t.x, t.y, t.z);
      vec3.lerp(this.target, this.point, center, share);
      this.target[1] = this.point[1];
      throwVelocity(this.velocity, this.point, this.target, flight, GRAVITY * body.gravityScale());
      body.setLinvel({ x: this.velocity[0], y: this.velocity[1], z: this.velocity[2] }, true);
    }
  }

  // A blade's sweep hits each body it passed through once a strike, carrying it on at the blade's
  // velocity there
  private cut(collision: CollisionWorldSystem, sweep: PropSweep, deltaTime: number): void {
    if (deltaTime <= 0) return;
    const { strike, effect, radius } = sweep;
    for (const body of collision.propsIn(sweep.at, sweep.rotation, sweep.shape, this.reached)) {
      // Only a prop's own body: a blade cuts through a cluster rather than batting its ball away
      if (strike.hits.has(body.handle) || !collision.propOf(body)) continue;
      strike.hits.add(body.handle);
      const t = body.translation();
      vec3.set(this.point, t.x, t.y, t.z);
      sweep.bladeAt(this.point, this.target, this.velocity);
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
  }

  // Leaves on a prop's body the force of the air at it until the next frame
  private blow(
    collision: CollisionWorldSystem,
    actions: PropActions,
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
    actions.air(this.air, this.point, TURBULENCE, eddies, this.swirl);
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
}
