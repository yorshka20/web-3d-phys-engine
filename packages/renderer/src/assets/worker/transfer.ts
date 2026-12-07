/** The buffers of every typed array in a value, each once: a job's result moves, not copies. */
export function transferablesOf(value: unknown): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  const seen = new Set<object>();
  const visit = (item: unknown): void => {
    if (typeof item !== 'object' || item === null || seen.has(item)) return;
    seen.add(item);
    if (ArrayBuffer.isView(item)) {
      if (item.buffer instanceof ArrayBuffer) buffers.add(item.buffer);
      return;
    }
    if (item instanceof ArrayBuffer) {
      buffers.add(item);
      return;
    }
    if (item instanceof Map) {
      item.forEach((entry, key) => {
        visit(key);
        visit(entry);
      });
      return;
    }
    if (item instanceof Set) {
      item.forEach(visit);
      return;
    }
    for (const entry of Object.values(item)) visit(entry);
  };
  visit(value);
  return [...buffers];
}

/** The bytes as a buffer of their own, to hand over by transfer without detaching a larger one. */
export function ownedBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength &&
    bytes.buffer instanceof ArrayBuffer
    ? bytes.buffer
    : (bytes.slice().buffer as ArrayBuffer);
}
