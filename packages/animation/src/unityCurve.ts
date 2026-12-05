/**
 * A Unity AnimationCurve as the export serializes it — keys of (time, value, in slope, out
 * slope), clamped before the first key and after the last — evaluated as
 * AnimationCurve.Evaluate does for unweighted tangents: a cubic Hermite segment between two
 * keys, from the left key's out slope to the right key's in slope; an infinite slope (a
 * "constant" tangent) holds the left key's value across the segment.
 */
export interface UnityCurve {
  keys: readonly (readonly [time: number, value: number, inSlope: number, outSlope: number])[];
}

export function evaluateUnityCurve(curve: UnityCurve, time: number): number {
  const keys = curve.keys;
  if (keys.length === 0) return 0;
  if (time <= keys[0][0]) return keys[0][1];
  const last = keys[keys.length - 1];
  if (time >= last[0]) return last[1];
  let i = 0;
  while (keys[i + 1][0] < time) i++;
  const [t0, v0, , out0] = keys[i];
  const [t1, v1, in1] = keys[i + 1];
  const dt = t1 - t0;
  if (!Number.isFinite(out0) || !Number.isFinite(in1) || dt <= 0) return v0;
  const t = (time - t0) / dt;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * v0 +
    (t3 - 2 * t2 + t) * out0 * dt +
    (-2 * t3 + 3 * t2) * v1 +
    (t3 - t2) * in1 * dt
  );
}
