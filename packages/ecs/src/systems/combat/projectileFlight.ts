import { quat, vec3, type ReadonlyVec3 } from 'gl-matrix';
import type {
  BezierMidPoint,
  ProjectileTemplate,
} from '../../components/combat/SkillSpawnsComponent';

const UP: ReadonlyVec3 = [0, 1, 0];
// Unity's +x, the axis a Bézier template point's ratio runs along, in the engine's frame (the
// mirror through x)
const TEMPLATE_AXIS: ReadonlyVec3 = [-1, 0, 0];
const EPSILON = 1e-6;

/**
 * A projectile in flight, in world units (`unit` of them a metre): the client's move
 * pipelines (ProjectileComponent.ProjectileMovePipeline*) for a target that stays where it was
 * at launch.
 *
 * The flight runs on a scaled clock: each frame adds the frame's time times the speed curve
 * (at the flight's share of the finish duration) times the launch distance's speed scale. The
 * straight line moves by the speed on that clock; the parabola and the Bézier curves are
 * functions of it.
 */
export interface ProjectileFlight {
  template: ProjectileTemplate;
  unit: number;
  start: vec3;
  target: vec3;
  position: vec3;
  // The way it last moved (unit length): where it faces
  heading: vec3;
  // Seconds since launch, and the scaled clock
  elapsed: number;
  scaled: number;
  speedScale: number;
  // World units it has flown
  travelled: number;
  reached: boolean;
  // Scaled seconds from the start to the target (parabola, Bézier)
  travelDuration: number;
  // Bézier control points between start and target
  mids: vec3[];
  // Parabola: the ground direction, its speed and the upward speed at launch, and gravity
  xzDirection: vec3;
  xzSpeed: number;
  ySpeed: number;
  gravity: number;
}

/**
 * Launches `template` from `start` toward `target` (world points). `random` draws in [0, 1)
 * for the Bézier control points.
 */
export function launchProjectile(
  template: ProjectileTemplate,
  start: ReadonlyVec3,
  target: ReadonlyVec3,
  unit: number,
  random: () => number,
): ProjectileFlight {
  const line = vec3.subtract(vec3.create(), target, start);
  const distance = vec3.length(line);
  const heading = vec3.create();
  if (distance > EPSILON) vec3.scale(heading, line, 1 / distance);
  else vec3.set(heading, 0, 0, 1);
  const flight: ProjectileFlight = {
    template,
    unit,
    start: vec3.clone(start),
    target: vec3.clone(target),
    position: vec3.clone(start),
    heading,
    elapsed: 0,
    scaled: 0,
    speedScale: template.speedScaleWithDistance
      ? template.speedScaleWithDistance(distance / unit)
      : 1,
    travelled: 0,
    reached: false,
    travelDuration: 0,
    mids: [],
    xzDirection: vec3.create(),
    xzSpeed: 0,
    ySpeed: 0,
    gravity: 0,
  };
  const { motion } = template;
  const speed = template.speed * unit;
  if (motion.kind === 'bezier') {
    flight.travelDuration = speed > 0 ? distance / speed : 0;
    flight.mids = motion.mids.map((mid) => bezierMidPoint(mid, start, target, unit, random));
  } else if (motion.kind === 'parabola') {
    launchParabola(flight, motion, speed);
  }
  return flight;
}

// ProjectileMovePipelineParabola._InitWithSpeedAndGravity / _InitWithVertexAndDynamicDuration
function launchParabola(
  flight: ProjectileFlight,
  motion: Extract<ProjectileTemplate['motion'], { kind: 'parabola' }>,
  speed: number,
): void {
  const { start, target, unit } = flight;
  vec3.set(flight.xzDirection, target[0] - start[0], 0, target[2] - start[2]);
  const ground = vec3.length(flight.xzDirection);
  if (ground > EPSILON) vec3.scale(flight.xzDirection, flight.xzDirection, 1 / ground);
  const rise = target[1] - start[1];
  if (motion.by === 'speedAndGravity') {
    flight.xzSpeed = speed;
    flight.gravity = motion.gravity * unit;
    const duration = speed > 0 ? ground / speed : 0;
    flight.travelDuration = duration;
    flight.ySpeed = duration > 0 ? rise / duration + (flight.gravity * duration) / 2 : 0;
    return;
  }
  const duration = motion.travelDuration;
  flight.travelDuration = duration;
  flight.xzSpeed = duration > 0 ? ground / duration : 0;
  const apex = motion.vertexYOffset * unit + Math.max(start[1], target[1]);
  const up = apex - start[1];
  const down = apex - target[1];
  if (duration <= 0 || up <= 0) return;
  const k = down > 0 ? Math.sqrt(up / down) : 1;
  const rising = (k * duration) / (k + 1);
  flight.ySpeed = (2 * up) / rising;
  flight.gravity = flight.ySpeed / rising;
}

/**
 * ProjectileMovePipelineBezier2D.CalculateTemplateMidPoint and CalculateMidPoint: a point at
 * `ratio` along the template axis, turned `angle` about it at `radius`, carried onto the line
 * from the start to the target — first the axis onto the line's ground direction, then that
 * onto the line — and, when `scaledRadius`, scaled by the line's length.
 */
export function bezierMidPoint(
  mid: BezierMidPoint,
  start: ReadonlyVec3,
  target: ReadonlyVec3,
  unit: number,
  random: () => number,
): vec3 {
  const range = ([min, max]: readonly [number, number]) => min + (max - min) * random();
  const angle = (range(mid.angle) * Math.PI) / 180;
  const radius = range(mid.radius);
  const ratio = range(mid.ratio);
  const offset = vec3.fromValues(
    TEMPLATE_AXIS[0] * ratio,
    Math.sin(angle) * radius,
    Math.cos(angle) * radius,
  );
  const line = vec3.subtract(vec3.create(), target, start);
  const length = vec3.length(line);
  const ground = vec3.fromValues(line[0], 0, line[2]);
  const toGround = quat.create();
  if (vec3.squaredLength(ground) > EPSILON) {
    quat.rotationTo(toGround, TEMPLATE_AXIS, vec3.normalize(ground, ground));
  }
  const axis = vec3.transformQuat(vec3.create(), TEMPLATE_AXIS, toGround);
  const toLine = quat.create();
  if (length > EPSILON) {
    quat.rotationTo(toLine, axis, vec3.scale(vec3.create(), line, 1 / length));
  }
  vec3.transformQuat(offset, offset, quat.multiply(quat.create(), toLine, toGround));
  vec3.scale(offset, offset, mid.scaledRadius ? length : unit);
  return vec3.add(offset, offset, start);
}

/** Moves the flight on by `deltaTime` seconds. */
export function stepProjectile(flight: ProjectileFlight, deltaTime: number): void {
  const { template } = flight;
  const before = vec3.clone(flight.position);
  const share = (time: number) =>
    template.finishDuration > 0 ? time / template.finishDuration : 0;
  const moving = !flight.reached || template.keepMoveOnReach;
  if (template.motion.kind === 'straight') {
    // ProjectileMovePipelineStraightLine.Move: the speed curve at the elapsed time, toward the
    // target until it is reached, then on along its heading
    if (moving) {
      const step =
        template.speed *
        flight.unit *
        template.speedCurve(share(flight.elapsed)) *
        flight.speedScale *
        deltaTime;
      const toTarget = vec3.subtract(vec3.create(), flight.target, flight.position);
      const remaining = vec3.length(toTarget);
      if (!flight.reached && remaining <= step) {
        vec3.copy(flight.position, flight.target);
        flight.reached = true;
      } else {
        if (!flight.reached && remaining > EPSILON) {
          vec3.scale(flight.heading, toTarget, 1 / remaining);
        }
        vec3.scaleAndAdd(flight.position, flight.position, flight.heading, step);
      }
    }
  } else if (moving) {
    // The parabola and the Bézier curves: the curve at the middle of the frame
    flight.scaled +=
      template.speedCurve(share(flight.elapsed + deltaTime / 2)) * deltaTime * flight.speedScale;
    if (flight.scaled >= flight.travelDuration) flight.reached = true;
    const time =
      flight.reached && !template.keepMoveOnReach ? flight.travelDuration : flight.scaled;
    if (template.motion.kind === 'parabola') parabolaAt(flight, time, flight.position);
    else bezierAt(flight, flight.travelDuration > 0 ? time / flight.travelDuration : 1);
  }
  flight.elapsed += deltaTime;
  const moved = vec3.distance(before, flight.position);
  flight.travelled += moved;
  if (moved > EPSILON)
    vec3.scale(flight.heading, vec3.subtract(before, flight.position, before), 1 / moved);
}

function parabolaAt(flight: ProjectileFlight, time: number, out: vec3): vec3 {
  vec3.scaleAndAdd(out, flight.start, flight.xzDirection, flight.xzSpeed * time);
  return vec3.scaleAndAdd(out, out, UP, flight.ySpeed * time - (flight.gravity * time * time) / 2);
}

// A quadratic Bézier through one control point, a cubic through two
function bezierAt(flight: ProjectileFlight, t: number): void {
  const points = [flight.start, ...flight.mids, flight.target];
  const n = points.length - 1;
  const out = vec3.zero(flight.position);
  for (let i = 0; i <= n; i++) {
    const weight = binomial(n, i) * (1 - t) ** (n - i) * t ** i;
    vec3.scaleAndAdd(out, out, points[i], weight);
  }
}

function binomial(n: number, k: number): number {
  let result = 1;
  for (let i = 1; i <= k; i++) result = (result * (n - i + 1)) / i;
  return result;
}

/**
 * Whether the flight is over (ProjectileComponent.FinishProjectile's reasons): it reached its
 * target and finishes there, or ran its finish duration, or flew its finish distance.
 */
export function projectileFinished(flight: ProjectileFlight): boolean {
  const { template } = flight;
  if (flight.reached && template.finishOnReach) return true;
  if (template.finishDuration > 0 && flight.elapsed >= template.finishDuration) return true;
  return template.finishDistance > 0 && flight.travelled >= template.finishDistance * flight.unit;
}
