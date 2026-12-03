/**
 * Deterministic randomness of the particle simulation. Unity's Shuriken RNG is not public, so
 * the goal is "same distributions, reproducible here", not per-particle parity with Unity.
 *
 * A system draws from one sequential stream (start delay, emission decisions, each particle's
 * seed); every per-particle value is a hash of that particle's seed and a fixed salt, so the
 * values a particle uses never depend on how many draws other modules made before it.
 */

const UINT32 = 4294967296;

/** mulberry32: a small, fast 32-bit generator with a full 2^32 period. */
export class ParticleRandom {
  private state = 0;

  constructor(seed = 0) {
    this.reset(seed);
  }

  reset(seed: number): void {
    this.state = seed >>> 0;
  }

  nextUint32(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  /** Uniform in [0, 1). */
  next(): number {
    return this.nextUint32() / UINT32;
  }
}

/** lowbias32 (Chris Wellons' integer hash): a well-mixed uint32 from a uint32. */
export function hashUint32(x: number): number {
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 0x7feb352d);
  x = (x ^ (x >>> 15)) >>> 0;
  x = Math.imul(x, 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}

/** A stable value in [0, 1) for one (particle seed, purpose) pair. */
export function hash01(seed: number, salt: number): number {
  return hashUint32((seed ^ Math.imul(salt + 1, 0x9e3779b9)) >>> 0) / UINT32;
}

/** The seed of system `index` of an effect: the cooked seed mixed with the index. */
export function systemSeed(seed: number, index: number): number {
  return hashUint32((seed ^ Math.imul(index + 1, 0x85ebca6b)) >>> 0);
}

// Salts of the per-particle random values: one per purpose, never shared
export const Salt = {
  Random: 0,
  Lifetime: 1,
  Speed: 2,
  Size: 3,
  Rotation: 4,
  RotationFlip: 5,
  Color: 6,
  Gravity: 7,
  ShapeA: 8,
  ShapeB: 9,
  ShapeC: 10,
  ShapeD: 11,
  ShapeDirA: 12,
  ShapeDirB: 13,
  ShapePosA: 14,
  ShapePosB: 15,
  ShapePosC: 16,
  ColorOverLifetime: 17,
  SizeOverLifetime: 18,
  RotationOverLifetime: 19,
  RotationBySpeed: 20,
  VelocityOverLifetime: 21,
  Orbital: 22,
  Radial: 23,
  SpeedModifier: 24,
  Force: 25,
  LimitVelocity: 26,
  Drag: 27,
  InheritVelocity: 28,
  NoiseStrength: 29,
  SheetFrame: 30,
  SheetStartFrame: 31,
  SheetRow: 32,
  Custom1: 33,
  Custom2: 34,
  ShapeDirC: 35,
} as const;
