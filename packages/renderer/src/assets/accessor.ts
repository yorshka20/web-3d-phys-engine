import type { Accessor } from '@gltf-transform/core';

/**
 * An accessor's values as floats. A normalized integer accessor (a COLOR_0 in u8/u16, a
 * quantized rotation decoded from EXT_meshopt_compression) hands back raw integers from
 * getArray(); getElement applies the normalization.
 */
export function readAccessorFloats(accessor: Accessor): Float32Array {
  if (!accessor.getNormalized()) {
    return new Float32Array(accessor.getArray() as ArrayLike<number>);
  }
  const size = accessor.getElementSize();
  const out = new Float32Array(accessor.getCount() * size);
  const element = new Array<number>(size).fill(0);
  for (let i = 0; i < accessor.getCount(); i++) {
    accessor.getElement(i, element);
    out.set(element, i * size);
  }
  return out;
}
