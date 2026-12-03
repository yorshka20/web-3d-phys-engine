import type { VfxShape } from '@renderer/assets/vfx/types';
import { mat4, quat, vec3 } from 'gl-matrix';
import { Salt } from './random';

/**
 * The Shape module: where a particle is born and which way it starts moving, in the system's
 * space. Shapes are generated in Unity's shape space (cone and box emit along +Z, circle and
 * donut lie in XY, edge runs along X and emits along +Y), mirrored into the engine frame by
 * negating x (the cook's position rule), then placed by the shape's own transform — which the
 * cook already converted, so mirror-then-transform equals Unity's transform-then-mirror.
 */

/** A shape mesh's vertex data, in the engine frame (the cooked glb). */
export interface ParticleShapeMesh {
  positions: Float32Array; // xyz per vertex
  indices?: Uint16Array | Uint32Array; // triangle list; absent = non-indexed
}

/** A system's shape, with its transform resolved once. */
export interface ResolvedShape {
  shape: VfxShape;
  matrix: mat4;
  rotation: quat;
  mesh: ParticleShapeMesh | undefined;
}

export function resolveShape(shape: VfxShape, mesh: ParticleShapeMesh | undefined): ResolvedShape {
  const rotation = quat.fromValues(...shape.rotation);
  quat.normalize(rotation, rotation);
  const matrix = mat4.fromRotationTranslationScale(
    mat4.create(),
    rotation,
    shape.position,
    shape.scale,
  );
  return { shape, matrix, rotation, mesh };
}

const TAU = Math.PI * 2;
const p = vec3.create();
const d = vec3.create();

function radiusIn(radius: number, thickness: number, u: number, dims: number): number {
  const inner = radius * (1 - Math.min(Math.max(thickness, 0), 1));
  const a = Math.pow(inner, dims);
  return Math.pow(a + u * (Math.pow(radius, dims) - a), 1 / dims);
}

function arcAngle(
  shape: VfxShape,
  randoms: Float32Array,
  base: number,
  index: number,
  count: number,
  time: number,
) {
  switch (shape.arcMode) {
    case 'loop':
      return shape.arc * (time - Math.floor(time));
    case 'pingPong': {
      const f = time - 2 * Math.floor(time / 2);
      return shape.arc * (f < 1 ? f : 2 - f);
    }
    case 'burstSpread':
      return count > 0 ? (shape.arc * index) / count : 0;
    default:
      return shape.arc * randoms[base + Salt.ShapeA];
  }
}

function randomUnit(out: vec3, u: number, v: number): vec3 {
  const z = 2 * u - 1;
  const s = Math.sqrt(Math.max(0, 1 - z * z));
  const phi = TAU * v;
  return vec3.set(out, s * Math.cos(phi), s * Math.sin(phi), z);
}

function sampleMesh(
  mesh: ParticleShapeMesh,
  shape: VfxShape,
  randoms: Float32Array,
  base: number,
): void {
  const pos = mesh.positions;
  const vertexCount = Math.floor(pos.length / 3);
  if (vertexCount === 0) {
    vec3.set(p, 0, 0, 0);
    randomUnit(d, randoms[base + Salt.ShapeA], randoms[base + Salt.ShapeB]);
    return;
  }
  const triCount = Math.floor((mesh.indices ? mesh.indices.length : vertexCount) / 3);
  if (shape.meshEmitFrom === 'vertex' || triCount === 0) {
    const v = Math.min(Math.floor(randoms[base + Salt.ShapeA] * vertexCount), vertexCount - 1) * 3;
    vec3.set(p, pos[v], pos[v + 1], pos[v + 2]);
    vec3.copy(d, p);
    if (vec3.length(d) < 1e-6) vec3.set(d, 0, 0, 1);
    vec3.normalize(d, d);
    return;
  }
  const t = Math.min(Math.floor(randoms[base + Salt.ShapeA] * triCount), triCount - 1) * 3;
  const idx = mesh.indices;
  const a = (idx ? idx[t] : t) * 3;
  const b = (idx ? idx[t + 1] : t + 1) * 3;
  const c = (idx ? idx[t + 2] : t + 2) * 3;
  let u = randoms[base + Salt.ShapeB];
  let v = randoms[base + Salt.ShapeC];
  if (shape.meshEmitFrom === 'edge') {
    // One of the triangle's three edges
    const e = Math.floor(v * 3);
    const i0 = e === 0 ? a : e === 1 ? b : c;
    const i1 = e === 0 ? b : e === 1 ? c : a;
    for (let k = 0; k < 3; k++) p[k] = pos[i0 + k] + (pos[i1 + k] - pos[i0 + k]) * u;
  } else {
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    for (let k = 0; k < 3; k++) {
      p[k] = pos[a + k] + (pos[b + k] - pos[a + k]) * u + (pos[c + k] - pos[a + k]) * v;
    }
  }
  const e1x = pos[b] - pos[a];
  const e1y = pos[b + 1] - pos[a + 1];
  const e1z = pos[b + 2] - pos[a + 2];
  const e2x = pos[c] - pos[a];
  const e2y = pos[c + 1] - pos[a + 1];
  const e2z = pos[c + 2] - pos[a + 2];
  vec3.set(d, e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
  if (vec3.length(d) < 1e-12) vec3.set(d, 0, 0, 1);
  vec3.normalize(d, d);
}

/**
 * Writes the birth position (out[0..2]) and start direction (out[3..5]) of one particle, in
 * the system's space. `index` / `count` place the particle within its emission (burst spread),
 * `arcTime` drives the loop / ping-pong arc modes (one revolution per second, Unity's default
 * arc speed).
 */
export function sampleShape(
  resolved: ResolvedShape | undefined,
  randoms: Float32Array,
  base: number,
  index: number,
  count: number,
  arcTime: number,
  out: Float32Array,
): void {
  if (!resolved) {
    out[0] = out[1] = out[2] = 0;
    out[3] = 0;
    out[4] = 0;
    out[5] = 1;
    return;
  }
  const shape = resolved.shape;
  const ub = randoms[base + Salt.ShapeB];
  const uc = randoms[base + Salt.ShapeC];
  const ud = randoms[base + Salt.ShapeD];
  let mirrored = true;

  switch (shape.type) {
    case 'sphere':
    case 'hemisphere': {
      randomUnit(d, ub, uc);
      if (shape.type === 'hemisphere') d[2] = Math.abs(d[2]);
      vec3.scale(p, d, radiusIn(shape.radius, shape.radiusThickness, ud, 3));
      break;
    }
    case 'cone':
    case 'coneVolume': {
      const theta = arcAngle(shape, randoms, base, index, count, arcTime);
      const r = radiusIn(shape.radius, shape.radiusThickness, ub, 2);
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      vec3.set(p, r * c, r * s, 0);
      const spread = shape.radius > 0 ? (shape.angle * r) / shape.radius : 0;
      vec3.set(d, c * Math.sin(spread), s * Math.sin(spread), Math.cos(spread));
      if (shape.type === 'coneVolume') vec3.scaleAndAdd(p, p, d, shape.length * uc);
      break;
    }
    case 'box':
      vec3.set(p, ub - 0.5, uc - 0.5, ud - 0.5);
      vec3.set(d, 0, 0, 1);
      break;
    case 'boxShell': {
      const face = Math.min(Math.floor(randoms[base + Salt.ShapeA] * 6), 5);
      const axis = face >> 1;
      vec3.set(p, ub - 0.5, uc - 0.5, ud - 0.5);
      p[axis] = face & 1 ? 0.5 : -0.5;
      vec3.set(d, 0, 0, 1);
      break;
    }
    case 'boxEdge': {
      const edge = Math.min(Math.floor(randoms[base + Salt.ShapeA] * 12), 11);
      const axis = edge >> 2;
      const a1 = (axis + 1) % 3;
      const a2 = (axis + 2) % 3;
      p[axis] = ub - 0.5;
      p[a1] = edge & 1 ? 0.5 : -0.5;
      p[a2] = edge & 2 ? 0.5 : -0.5;
      vec3.set(d, 0, 0, 1);
      break;
    }
    case 'circle': {
      const theta = arcAngle(shape, randoms, base, index, count, arcTime);
      const r = radiusIn(shape.radius, shape.radiusThickness, ub, 2);
      vec3.set(d, Math.cos(theta), Math.sin(theta), 0);
      vec3.scale(p, d, r);
      break;
    }
    case 'edge': {
      const f =
        shape.arcMode === 'random'
          ? ub
          : arcAngle(shape, randoms, base, index, count, arcTime) / TAU;
      vec3.set(p, (2 * f - 1) * shape.radius, 0, 0);
      vec3.set(d, 0, 1, 0);
      break;
    }
    case 'rectangle':
      vec3.set(p, ub - 0.5, uc - 0.5, 0);
      vec3.set(d, 0, 0, 1);
      break;
    case 'donut': {
      const theta = arcAngle(shape, randoms, base, index, count, arcTime);
      const rx = Math.cos(theta);
      const ry = Math.sin(theta);
      const phi = TAU * ub;
      const tube = radiusIn(shape.donutRadius, shape.radiusThickness, uc, 2);
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      vec3.set(d, rx * cp, ry * cp, sp);
      vec3.set(p, rx * shape.radius, ry * shape.radius, 0);
      vec3.scaleAndAdd(p, p, d, tube);
      break;
    }
    case 'mesh':
      if (resolved.mesh) {
        sampleMesh(resolved.mesh, shape, randoms, base);
        mirrored = false;
      } else {
        // Without the mesh's vertex data: a point source at the shape origin
        vec3.set(p, 0, 0, 0);
        randomUnit(d, ub, uc);
      }
      break;
  }

  if (mirrored) {
    p[0] = -p[0];
    d[0] = -d[0];
  }

  if (shape.sphericalDirection > 0 && vec3.length(p) > 1e-6) {
    const len = vec3.length(p);
    for (let k = 0; k < 3; k++) d[k] += (p[k] / len - d[k]) * shape.sphericalDirection;
  }
  if (shape.randomDirection > 0) {
    const u = randoms[base + Salt.ShapeDirA];
    const v = randoms[base + Salt.ShapeDirB];
    const z = 2 * u - 1;
    const s = Math.sqrt(Math.max(0, 1 - z * z));
    const phi = TAU * v;
    d[0] += (s * Math.cos(phi) - d[0]) * shape.randomDirection;
    d[1] += (s * Math.sin(phi) - d[1]) * shape.randomDirection;
    d[2] += (z - d[2]) * shape.randomDirection;
  }
  if (vec3.length(d) < 1e-6) vec3.set(d, 0, 0, 1);
  vec3.normalize(d, d);
  if (shape.randomPosition > 0) {
    const u = randoms[base + Salt.ShapePosA];
    const v = randoms[base + Salt.ShapePosB];
    const w = Math.cbrt(randoms[base + Salt.ShapePosC]) * shape.randomPosition;
    const z = 2 * u - 1;
    const s = Math.sqrt(Math.max(0, 1 - z * z));
    const phi = TAU * v;
    p[0] += s * Math.cos(phi) * w;
    p[1] += s * Math.sin(phi) * w;
    p[2] += z * w;
  }

  vec3.transformMat4(p, p, resolved.matrix);
  vec3.transformQuat(d, d, resolved.rotation);
  out[0] = p[0];
  out[1] = p[1];
  out[2] = p[2];
  out[3] = d[0];
  out[4] = d[1];
  out[5] = d[2];
}
