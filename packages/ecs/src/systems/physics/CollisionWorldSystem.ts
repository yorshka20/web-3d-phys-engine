import type RAPIER from '@dimforge/rapier3d-compat';
import { mat4, quat, vec3 } from 'gl-matrix';
import type { MeshoptSimplifier } from 'meshoptimizer';
import {
  ColliderComponent,
  type Collider3DShape,
} from '../../components/physics/ColliderComponent';
import { type RigidProp, RigidPropsComponent } from '../../components/physics/RigidPropsComponent';
import { Transform3DComponent } from '../../components/physics/Transform3DComponent';
import { SystemPriorities } from '../../constants/systemPriorities';
import type { Entity } from '../../core/ecs/Entity';
import { System } from '../../core/ecs/System';
import type { Vec3 } from '../../types/types';
import { collisionMesh } from './collisionMesh';

type Rapier = typeof RAPIER;

// Collision groups (rapier InteractionGroups: membership in the high 16 bits, filter in the low)
const STATIC = 1 << 0;
const CHARACTER = 1 << 1;
const PROP = 1 << 2;
const groups = (membership: number, filter: number) => (membership << 16) | filter;
// Static geometry meets everything; a character's body moves through the static world only.
// Its pusher, a kinematic twin of the body, shoves the props it walks into; props never push
// back, so a leaf or a box never blocks a character.
const STATIC_GROUPS = groups(STATIC, 0xffff);
const CHARACTER_GROUPS = groups(CHARACTER, STATIC);
const PUSHER_GROUPS = groups(CHARACTER, PROP);
const PROP_GROUPS = groups(PROP, STATIC | CHARACTER | PROP);
// What a prop query sees
const PROP_QUERY = groups(0xffff, PROP);
// What a ground query sees
const GROUND_QUERY = groups(0xffff, STATIC);

// The character controller's tolerances, as shares of the body's height, so they hold at any
// scale the stage draws characters at: the skin it keeps off surfaces, the highest step it
// climbs, the farthest drop it stays glued to the ground over (walking down a slope or a step)
const SKIN = 0.01;
const STEP_HEIGHT = 0.25;
const STEP_MIN_WIDTH = 0.1;
const SNAP_DISTANCE = 0.25;
// Steepest slope walked up, and the slope a character slides down from
const MAX_CLIMB = (50 * Math.PI) / 180;
const MIN_SLIDE = (55 * Math.PI) / 180;
// The least up component of a surface's normal a body stands on rather than slides off
const MIN_SUPPORT_UP = Math.cos(MIN_SLIDE);
const DOWN = { x: 0, y: -1, z: 0 };
// The shortest move rapier's character controller sweeps; a shorter one only depenetrates
const CONTROLLER_MIN_MOVE = 1e-5;
// The dynamic simulation's fixed step, and the most steps one frame runs (a long frame drops
// time rather than spiralling)
const STEP = 1 / 60;
const MAX_STEPS = 4;
export const GRAVITY = 9.81;
// The air's resistance to a plate (a leaf) spinning, a second⁻¹; its drag along the flow is
// PropDynamicsSystem's
const PLATE_SPIN_DAMPING = 2;
// A clump of props is mostly air: it loses its motion to it, and rolls reluctantly
const BALL_DAMPING = 1.5;

interface Body {
  entity: Entity;
  shape: Collider3DShape;
  collider: RAPIER.Collider;
  controller?: RAPIER.KinematicCharacterController;
  // A capsule's kinematic twin in the dynamic simulation, carried from where it stood at the last
  // step to where the body was last moved (its center)
  pusher?: RAPIER.RigidBody;
  pushFrom: Vec3 | undefined;
  pushTo: Vec3 | undefined;
  // The transform the collider was last placed at (static shapes)
  placed: Float32Array;
}

/** The prop a body is: its field and its index there. */
export interface PropOwner {
  field: RigidPropsComponent;
  index: number;
}

interface PropBodies {
  // The field's props the bodies were made for
  source: readonly RigidProp[];
  bodies: RAPIER.RigidBody[];
}

export interface CharacterMove {
  // The bottom of the body after the move, world units
  feet: Vec3;
  // Standing on something after the move
  grounded: boolean;
}

export interface GroundHit {
  point: Vec3;
  normal: Vec3;
  distance: number;
}

/**
 * The 3D collision world: one rapier world holding a collider for every 3D ColliderComponent
 * (ColliderComponent.shape3D) on the entities, and the queries the other systems ask it —
 * moving a character's body through the world (moveCharacter) and casting rays at the static
 * geometry (castGround).
 *
 * Each frame, ahead of the character movement, it brings the world up to the components: a new
 * component gets its collider, one whose entity or component is gone has it removed, `enabled`
 * switches the collider on and off, and a static shape follows its entity's transform; a prop
 * field (RigidPropsComponent) gets a dynamic body a prop. Then the dynamic bodies move on in
 * fixed steps, under the forces PropDynamicsSystem left on them last frame, and each character's
 * pusher follows its body's last move to shove them. A world of colliders alone only steps after
 * a change, which is what refreshes rapier's query structures.
 *
 * The world is the system's own: created in init (rapier's wasm loads then), freed in destroy.
 */
export class CollisionWorldSystem extends System {
  static readonly systemName = 'CollisionWorldSystem';

  private rapier: Rapier | undefined;
  private physics: RAPIER.World | undefined;
  private readonly bodies = new Map<ColliderComponent, Body>();
  private readonly seen = new Set<ColliderComponent>();
  private readonly props = new Map<RigidPropsComponent, PropBodies>();
  // Each prop body's field and index, by the body's handle
  private readonly owners = new Map<number, PropOwner>();
  private readonly seenProps = new Set<RigidPropsComponent>();
  // Simulated time not yet stepped, seconds
  private accumulator = 0;
  /**
   * Seconds the world was stepped through at its last update: what moved in it. Under a slow
   * frame it falls behind the frame's time (at most MAX_STEPS steps a frame), so whatever feeds
   * bodies in at a rate goes by it, or more would come in than the world moves on.
   */
  stepped = 0;
  // Milliseconds its last update's steps took
  stepTime = 0;
  private readonly matrix = mat4.create();
  private simplifier: typeof MeshoptSimplifier | undefined;
  private readonly rotation = quat.create();
  private readonly translation = vec3.create();

  constructor() {
    super(CollisionWorldSystem.systemName, SystemPriorities.COLLISION_WORLD, 'render');
  }

  async init(): Promise<void> {
    const rapier = (await import('@dimforge/rapier3d-compat')).default;
    await rapier.init();
    this.rapier = rapier;
    // Gravity in metres; each dynamic body scales it by its world's units per metre
    this.physics = new rapier.World({ x: 0, y: -GRAVITY, z: 0 });
    const { MeshoptSimplifier: simplifier } = await import('meshoptimizer');
    await simplifier.ready;
    this.simplifier = simplifier;
  }

  update(deltaTime: number): void {
    const physics = this.physics;
    if (!physics) return;
    let changed = false;
    this.seen.clear();
    for (const entity of this.world.getEntitiesWithComponents([ColliderComponent])) {
      const component = entity.getComponent<ColliderComponent>(ColliderComponent.componentName);
      const shape = component.shape3D;
      if (!shape) continue;
      this.seen.add(component);
      let body = this.bodies.get(component);
      if (body && (body.shape !== shape || body.entity !== entity)) {
        this.release(component, body);
        body = undefined;
      }
      if (!body) {
        body = this.create(entity, shape);
        this.bodies.set(component, body);
        changed = true;
      }
      if (body.collider.isEnabled() !== component.enabled) {
        body.collider.setEnabled(component.enabled);
        body.pusher?.setEnabled(component.enabled);
        changed = true;
      }
      if (shape.kind !== 'capsule' && this.place(body)) changed = true;
    }
    for (const [component, body] of this.bodies) {
      if (!this.seen.has(component)) {
        this.release(component, body);
        changed = true;
      }
    }
    this.seenProps.clear();
    for (const entity of this.world.getEntitiesWithComponents([RigidPropsComponent])) {
      const component = entity.getComponent<RigidPropsComponent>(RigidPropsComponent.componentName);
      this.seenProps.add(component);
      // A pooled component handed out again holds another field: its props are another list
      if (this.props.get(component)?.source !== component.props) {
        this.fieldBodies(component);
        changed = true;
      }
    }
    for (const [component, props] of this.props) {
      if (!this.seenProps.has(component)) {
        this.removeProps(props);
        this.props.delete(component);
        changed = true;
      }
    }
    this.simulate(deltaTime, changed);
  }

  /**
   * Runs the dynamic simulation on by `deltaTime` in fixed steps, each carrying every
   * character's pusher its share of the way to where its body was last moved. Colliders that
   * changed are seen by the queries only once the world steps, so a change pulls the next step
   * forward when none is due (the time is borrowed from the next frames); with no dynamic body
   * in the world a change takes a step of its own, which moves nothing.
   */
  private simulate(deltaTime: number, changed: boolean): void {
    const physics = this.physics!;
    physics.timestep = STEP;
    this.stepped = 0;
    const start = performance.now();
    if (this.props.size === 0) {
      this.accumulator = 0;
      if (changed) physics.step();
      this.stepTime = performance.now() - start;
      return;
    }
    this.accumulator = Math.min(this.accumulator + deltaTime, MAX_STEPS * STEP);
    let steps = Math.floor(this.accumulator / STEP);
    if (changed && steps === 0) steps = 1;
    // At most one step is owed: colliders changing every frame (a static shape carried by a
    // moving entity) run the simulation at the frame rate rather than owing time without end
    this.accumulator = Math.max(this.accumulator - steps * STEP, -STEP);
    for (let i = 1; i <= steps; i++) {
      for (const body of this.bodies.values()) {
        const to = body.pushTo;
        if (!body.pusher || !to) continue;
        const from = body.pushFrom;
        // A pusher's first place is set, not travelled to from the origin
        if (!from) {
          body.pusher.setTranslation({ x: to[0], y: to[1], z: to[2] }, true);
          body.pushFrom = to;
          continue;
        }
        const t = i / steps;
        body.pusher.setNextKinematicTranslation({
          x: from[0] + (to[0] - from[0]) * t,
          y: from[1] + (to[1] - from[1]) * t,
          z: from[2] + (to[2] - from[2]) * t,
        });
      }
      physics.step();
    }
    this.stepped = steps * STEP;
    this.stepTime = performance.now() - start;
    if (steps === 0) return;
    for (const body of this.bodies.values()) {
      if (!body.pushTo) continue;
      body.pushFrom = body.pushTo;
      body.pushTo = undefined;
    }
  }

  /**
   * Puts a prop of a field at `position` / `rotation` (world units), at rest, `scale` times its
   * kind's size (and its mass the kind's times scale³, as the kind's material fills the bigger
   * box), and into the world if it was dormant; false while the field's bodies do not exist yet.
   */
  placeProp(
    component: RigidPropsComponent,
    index: number,
    position: Vec3,
    rotation: [number, number, number, number],
    scale = 1,
  ): boolean {
    const body = this.fieldBodies(component)?.bodies[index];
    if (!body) return false;
    component.pile?.remove(index);
    const prop = component.props[index];
    const [hx, hy, hz] = component.kinds[prop.kind].halfExtents;
    const size = component.unit * scale;
    const collider = body.collider(0);
    collider.setHalfExtents({ x: hx * size, y: hy * size, z: hz * size });
    collider.setMass(component.kinds[prop.kind].mass * scale ** 3);
    prop.scale = scale;
    const [x, y, z, w] = rotation;
    body.setEnabled(true);
    body.setTranslation({ x: position[0], y: position[1], z: position[2] }, true);
    body.setRotation({ x, y, z, w }, true);
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    prop.dormant = false;
    return true;
  }

  // A field's bodies, made now when the field is newer than the last update: a prop placed the
  // frame its field is added falls from where it was put
  private fieldBodies(component: RigidPropsComponent): PropBodies | undefined {
    if (!this.physics) return undefined;
    let known = this.props.get(component);
    if (known?.source !== component.props) {
      if (known) this.removeProps(known);
      known = this.createProps(component);
      this.props.set(component, known);
    }
    return known;
  }

  /** Takes a prop of a field out of the world: its body off, the prop dormant. */
  retireProp(component: RigidPropsComponent, index: number): void {
    component.pile?.remove(index);
    this.props.get(component)?.bodies[index]?.setEnabled(false);
    component.props[index].dormant = true;
  }

  /**
   * A dynamic ball among the props (a clump of them) at `position`, `radius` world units and
   * `mass` kilograms, under gravity in a world of `unit` units a metre; undefined until the world
   * exists. The caller frees it (`freeBall`).
   */
  createBall(
    position: Vec3,
    radius: number,
    mass: number,
    unit: number,
  ): RAPIER.RigidBody | undefined {
    const rapier = this.rapier;
    const physics = this.physics;
    if (!rapier || !physics) return undefined;
    const body = physics.createRigidBody(
      rapier.RigidBodyDesc.dynamic()
        .setTranslation(position[0], position[1], position[2])
        .setGravityScale(unit)
        .setLinearDamping(BALL_DAMPING)
        .setAngularDamping(BALL_DAMPING),
    );
    physics.createCollider(
      rapier.ColliderDesc.ball(radius)
        .setMass(mass)
        .setFriction(0.9)
        .setCollisionGroups(PROP_GROUPS),
      body,
    );
    return body;
  }

  /** Grows or shrinks a ball made by `createBall`. */
  resizeBall(body: RAPIER.RigidBody, radius: number, mass: number): void {
    const collider = body.collider(0);
    collider.setRadius(radius);
    collider.setMass(mass);
    body.wakeUp();
  }

  /** Frees a ball made by `createBall`. */
  freeBall(body: RAPIER.RigidBody): void {
    this.physics?.removeRigidBody(body);
  }

  /** Whether a body's collider touches another (a contact with points, not a near miss). */
  touching(body: RAPIER.RigidBody): boolean {
    const physics = this.physics;
    if (!physics) return false;
    const collider = body.collider(0);
    let touched = false;
    physics.contactPairsWith(collider, (other) => {
      if (touched) return;
      physics.contactPair(collider, other, (manifold) => {
        if (manifold.numContacts() > 0) touched = true;
      });
    });
    return touched;
  }

  /** The dynamic bodies of a prop field, in its props' order; undefined until they exist. */
  propBodies(component: RigidPropsComponent): readonly RAPIER.RigidBody[] | undefined {
    return this.props.get(component)?.bodies;
  }

  /** The prop a body is; undefined for any other body (a clump's ball). */
  propOf(body: RAPIER.RigidBody): PropOwner | undefined {
    return this.owners.get(body.handle);
  }

  /**
   * The prop bodies whose colliders meet `shape` placed at `position` / `rotation`, into `out`.
   * They are collected first because a body cannot be changed while the query runs: rapier holds
   * the world borrowed then, and the error a change raises inside its callback is lost.
   */
  propsIn(
    position: Vec3,
    rotation: { x: number; y: number; z: number; w: number },
    shape: RAPIER.Shape,
    out: RAPIER.RigidBody[],
  ): RAPIER.RigidBody[] {
    out.length = 0;
    this.physics?.intersectionsWithShape(
      { x: position[0], y: position[1], z: position[2] },
      rotation,
      shape,
      (collider) => {
        const body = collider.parent();
        if (body) out.push(body);
        return true;
      },
      undefined,
      PROP_QUERY,
    );
    return out;
  }

  /** The rapier module, for building query shapes; undefined until the world exists. */
  get module(): Rapier | undefined {
    return this.rapier;
  }

  // Whether `entity` has a body that takes part in collision (an enabled capsule in the world)
  hasBody(entity: Entity): boolean {
    const component = entity.tryGetComponent(ColliderComponent);
    const body = component && this.bodies.get(component);
    return !!body?.controller && component!.enabled && body.collider.isEnabled();
  }

  /**
   * Moves the body of `entity` (a capsule collider) from standing on `feet` by `desired`, world
   * units: it slides along what it meets, climbs steps, and keeps to the ground over small drops.
   * A walk on the ground asks no vertical move (rapier climbs no step under a downward one);
   * staying on the ground down a slope or a step is the snap's. `feet` is the point the body
   * stands on: the capsule floats its skin above it, which the controller keeps off surfaces.
   * Undefined when the entity's body takes no part in collision — no capsule, or disabled —
   * and nothing stops it.
   *
   * A body that `stands` before the move stays standing wherever a walkable surface lies within
   * the snap distance below it, and is set down on it: the controller's own grounded flag only
   * says whether the body ended the move touching the ground, which a bump or a step crossed
   * mid-move leaves false with the ground a hair below. Only a drop deeper than the snap
   * distance, or a surface too steep to stand on, takes the ground away.
   */
  moveCharacter(
    entity: Entity,
    feet: Vec3,
    desired: Vec3,
    stands: boolean,
  ): CharacterMove | undefined {
    const component = entity.tryGetComponent(ColliderComponent);
    const body = component && this.bodies.get(component);
    if (!body?.controller || body.shape.kind !== 'capsule' || !component!.enabled) return undefined;
    const half = body.shape.height / 2 + body.controller.offset();
    body.collider.setTranslation({ x: feet[0], y: feet[1] + half, z: feet[2] });
    const at: Vec3 = [feet[0], feet[1], feet[2]];
    let grounded = false;
    // Edge-case workaround of a rapier bug (rapier3d-compat 0.21): asked to stay put, the
    // controller depenetrates the body with a contact query that measures a capsule against a
    // half-space from the capsule's far side, and lifts a body standing on the endless ground
    // by a quarter of its height every such move. Nothing in this world pushes into a body
    // (static colliders only), so a move of nothing is left out of the controller; standing
    // comes from the support cast below. Drop the guard once the contact query is fixed.
    if (Math.hypot(desired[0], desired[1], desired[2]) >= CONTROLLER_MIN_MOVE) {
      body.controller.computeColliderMovement(
        body.collider,
        { x: desired[0], y: desired[1], z: desired[2] },
        undefined,
        CHARACTER_GROUPS,
      );
      const moved = body.controller.computedMovement();
      at[0] += moved.x;
      at[1] += moved.y;
      at[2] += moved.z;
      body.collider.setTranslation({ x: at[0], y: at[1] + half, z: at[2] });
      grounded = body.controller.computedGrounded();
    }
    if (!grounded && stands) {
      const support = this.physics!.castShape(
        body.collider.translation(),
        body.collider.rotation(),
        DOWN,
        body.collider.shape,
        body.controller.offset(),
        SNAP_DISTANCE * body.shape.height,
        true,
        undefined,
        CHARACTER_GROUPS,
        body.collider,
      );
      if (support && support.normal1.y >= MIN_SUPPORT_UP) {
        at[1] -= support.time_of_impact;
        body.collider.setTranslation({ x: at[0], y: at[1] + half, z: at[2] });
        grounded = true;
      }
    }
    body.pushTo = [at[0], at[1] + half, at[2]];
    return { feet: at, grounded };
  }

  /**
   * The first static surface along the ray from `origin` in the unit direction `direction`,
   * within `maxDistance` world units.
   */
  castGround(origin: Vec3, direction: Vec3, maxDistance: number): GroundHit | undefined {
    const rapier = this.rapier;
    const physics = this.physics;
    if (!rapier || !physics) return undefined;
    const ray = new rapier.Ray(
      { x: origin[0], y: origin[1], z: origin[2] },
      { x: direction[0], y: direction[1], z: direction[2] },
    );
    const hit = physics.castRayAndGetNormal(ray, maxDistance, true, undefined, GROUND_QUERY);
    if (!hit) return undefined;
    const t = hit.timeOfImpact;
    return {
      point: [
        origin[0] + direction[0] * t,
        origin[1] + direction[1] * t,
        origin[2] + direction[2] * t,
      ],
      normal: [hit.normal.x, hit.normal.y, hit.normal.z],
      distance: t,
    };
  }

  // The number of colliders in the world
  get colliderCount(): number {
    return this.physics?.colliders.len() ?? 0;
  }

  destroy(): void {
    this.physics?.free();
    this.physics = undefined;
    this.bodies.clear();
    this.props.clear();
    this.owners.clear();
  }

  // A handle is reused once its body is gone, so the owner goes with the body
  private removeProps(props: PropBodies): void {
    for (const body of props.bodies) {
      this.owners.delete(body.handle);
      this.physics!.removeRigidBody(body);
    }
  }

  private createProps(component: RigidPropsComponent): PropBodies {
    const rapier = this.rapier!;
    const physics = this.physics!;
    const unit = component.unit;
    physics.lengthUnit = unit;
    const bodies = component.props.map((prop, index) => {
      const kind = component.kinds[prop.kind];
      const [x, y, z, w] = prop.rotation;
      const body = physics.createRigidBody(
        rapier.RigidBodyDesc.dynamic()
          .setTranslation(prop.position[0], prop.position[1], prop.position[2])
          .setRotation({ x, y, z, w })
          .setGravityScale(unit)
          .setAngularDamping(kind.air === 'plate' ? PLATE_SPIN_DAMPING : 0)
          .setCcdEnabled(true)
          .setEnabled(!prop.dormant),
      );
      const [hx, hy, hz] = kind.halfExtents;
      const size = unit * (prop.scale ?? 1);
      physics.createCollider(
        rapier.ColliderDesc.cuboid(hx * size, hy * size, hz * size)
          .setMass(kind.mass)
          .setFriction(0.8)
          .setCollisionGroups(PROP_GROUPS),
        body,
      );
      this.owners.set(body.handle, { field: component, index });
      return body;
    });
    return { source: component.props, bodies };
  }

  private create(entity: Entity, shape: Collider3DShape): Body {
    const rapier = this.rapier!;
    const physics = this.physics!;
    let desc: RAPIER.ColliderDesc;
    switch (shape.kind) {
      case 'mesh': {
        const mesh =
          shape.tolerance === undefined
            ? shape
            : collisionMesh(this.simplifier!, shape, shape.tolerance);
        desc = rapier.ColliderDesc.trimesh(mesh.positions, mesh.indices);
        break;
      }
      case 'box':
        desc = rapier.ColliderDesc.cuboid(
          shape.halfExtents[0],
          shape.halfExtents[1],
          shape.halfExtents[2],
        );
        break;
      case 'plane':
        desc = new rapier.ColliderDesc(new rapier.HalfSpace({ x: 0, y: 1, z: 0 }));
        break;
      case 'capsule': {
        const radius = Math.min(shape.radius, shape.height / 2);
        desc = rapier.ColliderDesc.capsule(shape.height / 2 - radius, radius);
        break;
      }
    }
    desc.setCollisionGroups(shape.kind === 'capsule' ? CHARACTER_GROUPS : STATIC_GROUPS);
    const collider = physics.createCollider(desc);
    const body: Body = {
      entity,
      shape,
      collider,
      pushFrom: undefined,
      pushTo: undefined,
      placed: new Float32Array(7).fill(NaN),
    };
    if (shape.kind === 'capsule') {
      const pusher = physics.createRigidBody(rapier.RigidBodyDesc.kinematicPositionBased());
      physics.createCollider(
        rapier.ColliderDesc.capsule(
          shape.height / 2 - Math.min(shape.radius, shape.height / 2),
          Math.min(shape.radius, shape.height / 2),
        ).setCollisionGroups(PUSHER_GROUPS),
        pusher,
      );
      body.pusher = pusher;
      const controller = physics.createCharacterController(SKIN * shape.height);
      controller.setUp({ x: 0, y: 1, z: 0 });
      controller.setSlideEnabled(true);
      controller.enableAutostep(STEP_HEIGHT * shape.height, STEP_MIN_WIDTH * shape.height, false);
      controller.enableSnapToGround(SNAP_DISTANCE * shape.height);
      controller.setMaxSlopeClimbAngle(MAX_CLIMB);
      controller.setMinSlopeSlideAngle(MIN_SLIDE);
      body.controller = controller;
    }
    return body;
  }

  // Places a static collider at its entity's transform (and its box's center); whether it moved
  private place(body: Body): boolean {
    const transform = body.entity.tryGetComponent(Transform3DComponent);
    if (transform) {
      transform.getWorldMatrix(this.matrix);
      mat4.getTranslation(this.translation, this.matrix);
      mat4.getRotation(this.rotation, this.matrix);
    } else {
      vec3.zero(this.translation);
      quat.identity(this.rotation);
    }
    if (body.shape.kind === 'box') {
      const center = vec3.transformQuat(vec3.create(), body.shape.center, this.rotation);
      vec3.add(this.translation, this.translation, center);
    }
    const placed = body.placed;
    const t = this.translation;
    const r = this.rotation;
    if (
      placed[0] === t[0] &&
      placed[1] === t[1] &&
      placed[2] === t[2] &&
      placed[3] === r[0] &&
      placed[4] === r[1] &&
      placed[5] === r[2] &&
      placed[6] === r[3]
    ) {
      return false;
    }
    placed.set([t[0], t[1], t[2], r[0], r[1], r[2], r[3]]);
    body.collider.setTranslation({ x: t[0], y: t[1], z: t[2] });
    body.collider.setRotation({ x: r[0], y: r[1], z: r[2], w: r[3] });
    return true;
  }

  private release(component: ColliderComponent, body: Body): void {
    const physics = this.physics!;
    if (body.controller) physics.removeCharacterController(body.controller);
    if (body.pusher) physics.removeRigidBody(body.pusher);
    physics.removeCollider(body.collider, false);
    this.bodies.delete(component);
  }
}
