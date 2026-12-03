import { ParticleRandom } from './random';

/**
 * The noise field of the Noise module: Ken Perlin's improved gradient noise (2002), with a
 * permutation table shuffled from a fixed seed so the field is identical on every run. Unity's
 * own noise function is not documented; this keeps its character (smooth, zero-mean, roughly
 * [-1, 1], frequency-scaled) without claiming numeric parity.
 */

const perm = new Uint8Array(512);
{
  const random = new ParticleRandom(0x5eed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random.next() * (i + 1));
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(t: number, a: number, b: number): number {
  return a + t * (b - a);
}

function grad(hash: number, x: number, y: number, z: number): number {
  const h = hash & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

export function noise3(x: number, y: number, z: number): number {
  const fx = Math.floor(x);
  const fy = Math.floor(y);
  const fz = Math.floor(z);
  const X = fx & 255;
  const Y = fy & 255;
  const Z = fz & 255;
  x -= fx;
  y -= fy;
  z -= fz;
  const u = fade(x);
  const v = fade(y);
  const w = fade(z);
  const A = perm[X] + Y;
  const AA = perm[A] + Z;
  const AB = perm[A + 1] + Z;
  const B = perm[X + 1] + Y;
  const BA = perm[B] + Z;
  const BB = perm[B + 1] + Z;
  return lerp(
    w,
    lerp(
      v,
      lerp(u, grad(perm[AA], x, y, z), grad(perm[BA], x - 1, y, z)),
      lerp(u, grad(perm[AB], x, y - 1, z), grad(perm[BB], x - 1, y - 1, z)),
    ),
    lerp(
      v,
      lerp(u, grad(perm[AA + 1], x, y, z - 1), grad(perm[BA + 1], x - 1, y, z - 1)),
      lerp(u, grad(perm[AB + 1], x, y - 1, z - 1), grad(perm[BB + 1], x - 1, y - 1, z - 1)),
    ),
  );
}

/**
 * Fractal sum of `octaves` layers: each layer's amplitude is multiplied by `octaveMultiplier`
 * and its frequency by `octaveScale`, normalized by the total amplitude.
 */
export function fractalNoise3(
  x: number,
  y: number,
  z: number,
  octaves: number,
  octaveMultiplier: number,
  octaveScale: number,
): number {
  let sum = 0;
  let amplitude = 1;
  let total = 0;
  let frequency = 1;
  const n = Math.max(1, Math.min(8, Math.floor(octaves)));
  for (let i = 0; i < n; i++) {
    sum += noise3(x * frequency, y * frequency, z * frequency) * amplitude;
    total += amplitude;
    amplitude *= octaveMultiplier;
    frequency *= octaveScale;
  }
  return total > 0 ? sum / total : 0;
}
