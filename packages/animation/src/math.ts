// Readers and a copy over packed float arrays at an offset. A subarray view would do the same
// but allocates an object per call, and these run per node per frame.

export function vec3At<T extends { [index: number]: number }>(
  out: T,
  values: ArrayLike<number>,
  offset: number,
): T {
  out[0] = values[offset];
  out[1] = values[offset + 1];
  out[2] = values[offset + 2];
  return out;
}

export function quatAt<T extends { [index: number]: number }>(
  out: T,
  values: ArrayLike<number>,
  offset: number,
): T {
  out[0] = values[offset];
  out[1] = values[offset + 1];
  out[2] = values[offset + 2];
  out[3] = values[offset + 3];
  return out;
}

export function mat4At<T extends { [index: number]: number }>(
  out: T,
  values: ArrayLike<number>,
  offset: number,
): T {
  for (let i = 0; i < 16; i++) out[i] = values[offset + i];
  return out;
}

/** `target[offset..offset+count) ← source[sourceOffset..sourceOffset+count)` */
export function copyAt(
  target: Float32Array | Float64Array,
  offset: number,
  source: ArrayLike<number>,
  sourceOffset: number,
  count: number,
): void {
  for (let i = 0; i < count; i++) target[offset + i] = source[sourceOffset + i];
}
