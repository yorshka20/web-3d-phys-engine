/**
 * A keyframed scalar curve with Hermite tangents, the model of Unity's AnimationCurve for
 * non-weighted keys: between two keys the value follows the cubic Hermite spline through
 * their values with the outgoing slope of the first and the incoming slope of the second.
 * An infinite slope on either side holds the first key's value up to the second (a step).
 * Outside the keys the curve holds the end values (Unity's ClampForever wrap).
 */
export interface CurveKey {
  time: number;
  value: number;
  // Value per unit of time, entering and leaving the key
  inSlope: number;
  outSlope: number;
}

export type Curve = (time: number) => number;

/** A curve through `keys`, which must be ascending in time and at least one. */
export function hermiteCurve(keys: readonly CurveKey[]): Curve {
  if (keys.length === 0) throw new Error('A curve needs at least one key');
  for (let i = 1; i < keys.length; i++) {
    if (!(keys[i].time > keys[i - 1].time)) {
      throw new Error(`Curve keys are not ascending at key ${i} (time ${keys[i].time})`);
    }
  }
  const sorted = keys.map((key) => ({ ...key }));
  return (time) => evaluateHermite(sorted, time);
}

function evaluateHermite(keys: readonly CurveKey[], time: number): number {
  const last = keys.length - 1;
  if (time <= keys[0].time) return keys[0].value;
  if (time >= keys[last].time) return keys[last].value;
  let hi = 1;
  while (keys[hi].time < time) hi++;
  const a = keys[hi - 1];
  const b = keys[hi];
  if (!Number.isFinite(a.outSlope) || !Number.isFinite(b.inSlope)) return a.value;
  const span = b.time - a.time;
  const t = (time - a.time) / span;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * a.value +
    (t3 - 2 * t2 + t) * span * a.outSlope +
    (-2 * t3 + 3 * t2) * b.value +
    (t3 - t2) * span * b.inSlope
  );
}
