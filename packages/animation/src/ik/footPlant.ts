/**
 * Foot planting on uneven ground: how far each foot's ground lies above or below the level the
 * character stands at, turned into a pelvis drop and per-foot lifts, followed smoothly.
 *
 * A clip is authored on flat ground, so a foot's height in it is relative to the level the
 * character stands on. The lower of the two grounds sets the pelvis drop (the lower foot can
 * reach it); each foot then rises by its own ground's height above that level, the knee bending
 * to take it up. On flat ground everything is zero and the pose is the clip's.
 */
export interface FootPlantState {
  // Applied this frame, world units (negative = down), weight included
  pelvis: number;
  feet: [number, number];
  // How much of the plant applies (0 in the air, 1 standing)
  weight: number;
  // SmoothDamp velocities of pelvis, feet and weight
  rates: [number, number, number, number];
  // The unweighted values the springs follow
  raw: [number, number, number];
}

export interface FootPlantInput {
  // Ground height under each foot minus the level the character stands at, world units;
  // undefined where no ground was found
  grounds: [number | undefined, number | undefined];
  grounded: boolean;
  // The most the pelvis drops and a foot rises, world units
  maxDrop: number;
  maxLift: number;
  // Seconds the springs take to settle
  smoothTime: number;
}

export function createFootPlantState(): FootPlantState {
  return { pelvis: 0, feet: [0, 0], weight: 0, rates: [0, 0, 0, 0], raw: [0, 0, 0] };
}

/** Moves `state` one step of `dt` seconds toward the plant `input` asks for. */
export function planFeet(state: FootPlantState, input: FootPlantInput, dt: number): void {
  const left = clamp(input.grounds[0] ?? 0, -input.maxDrop, input.maxLift);
  const right = clamp(input.grounds[1] ?? 0, -input.maxDrop, input.maxLift);
  const pelvis = Math.min(left, right, 0);
  const { raw, rates } = state;
  const time = input.smoothTime;
  [raw[0], rates[0]] = smoothDamp(raw[0], pelvis, rates[0], time, dt);
  [raw[1], rates[1]] = smoothDamp(raw[1], left, rates[1], time, dt);
  [raw[2], rates[2]] = smoothDamp(raw[2], right, rates[2], time, dt);
  [state.weight, rates[3]] = smoothDamp(state.weight, input.grounded ? 1 : 0, rates[3], time, dt);
  state.weight = clamp(state.weight, 0, 1);
  state.pelvis = raw[0] * state.weight;
  state.feet[0] = raw[1] * state.weight;
  state.feet[1] = raw[2] * state.weight;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

// Unity's Mathf.SmoothDamp: a critically damped spring that never overshoots its target, snapped
// onto it once close so a settled plant is exactly the clip's pose
function smoothDamp(
  current: number,
  target: number,
  rate: number,
  smoothTime: number,
  dt: number,
): [number, number] {
  if (dt <= 0) return [current, rate];
  const omega = 2 / Math.max(0.0001, smoothTime);
  const x = omega * dt;
  const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (rate + omega * change) * dt;
  let nextRate = (rate - omega * temp) * decay;
  let next = target + (change + temp) * decay;
  // Settled within a hair, or past the target: on it
  if (Math.abs(next - target) < 1e-5 || target - current > 0 === next > target) {
    next = target;
    nextRate = 0;
  }
  return [next, nextRate];
}
