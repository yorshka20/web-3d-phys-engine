import { onHGRPControlChange } from '../../stages/hgrp/control';

/** A view of what the engine moves on its own each frame, for useSyncExternalStore. */
export interface FrameSample<T> {
  subscribe(listener: () => void): () => void;
  get(): T;
}

/**
 * Samples `read` once per frame while something displays it, and again as control mode changes
 * hands (the controlled character's components come and go then). The engine advances on its
 * own, so no action reports what changed.
 */
export function controlledFrameSample<T>(read: () => T): FrameSample<T> {
  const listeners = new Set<() => void>();
  let view = read();
  let frame = 0;
  let releaseControl: (() => void) | undefined;
  const update = () => {
    view = read();
    for (const listener of listeners) listener();
  };
  const sample = () => {
    frame = requestAnimationFrame(sample);
    update();
  };
  return {
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        view = read();
        frame = requestAnimationFrame(sample);
        releaseControl = onHGRPControlChange(update);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          cancelAnimationFrame(frame);
          releaseControl?.();
          releaseControl = undefined;
        }
      };
    },
    get: () => view,
  };
}
