/**
 * `next`, with every part deep-equal to the same part of `previous` replaced by that part of
 * `previous` (structural sharing). Plain objects and arrays are compared by content, anything
 * else by identity, so a re-read projection hands selectors back the objects they returned
 * before wherever nothing changed.
 */
export function keepEqual<T>(previous: T, next: T): T {
  if (Object.is(previous, next)) return previous;
  if (Array.isArray(previous) && Array.isArray(next)) {
    let same = previous.length === next.length;
    const merged = next.map((item, index) => {
      const kept = keepEqual(previous[index], item);
      if (kept !== previous[index]) same = false;
      return kept;
    });
    return (same ? previous : merged) as T;
  }
  if (isPlainObject(previous) && isPlainObject(next)) {
    const previousKeys = Object.keys(previous);
    let same = previousKeys.length === Object.keys(next).length;
    const merged: Record<string, unknown> = {};
    for (const key of Object.keys(next)) {
      merged[key] = keepEqual(previous[key], next[key]);
      if (merged[key] !== previous[key] || !(key in previous)) same = false;
    }
    return (same ? previous : merged) as T;
  }
  return next;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
