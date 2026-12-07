import type { StoreApi } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { keepEqual } from './keepEqual';

/** A read-only store of what the engine moves on its own each frame. */
export type FrameSampleStore<T> = Pick<StoreApi<T>, 'getState' | 'getInitialState' | 'subscribe'>;

export interface FrameSampleOptions {
  // Samples at most once per interval; the default samples every frame
  intervalMs?: number;
  // Something that changes what `read` reads between frames, and wakes a sample when it does
  wakeOn?: (sample: () => void) => () => void;
}

/**
 * A store of `read`, sampled once per frame while anything subscribes to it and not at all
 * otherwise. The engine advances on its own, so no action reports what changed: a sample is
 * stored only when it differs from the last, and its unchanged parts keep their identity
 * (keepEqual), so a selector that picks one part wakes its component only when that part moved.
 */
export function frameSampleStore<T>(
  read: () => T,
  { intervalMs = 0, wakeOn }: FrameSampleOptions = {},
): FrameSampleStore<T> {
  const store = createStore<T>()(read);
  let subscribers = 0;
  let frame = 0;
  let sampledAt = 0;
  let sleep: (() => void) | undefined;
  const update = () => {
    const previous = store.getState();
    const next = keepEqual(previous, read());
    if (next !== previous) store.setState(next, true);
  };
  const sample = (now: number) => {
    frame = requestAnimationFrame(sample);
    if (now - sampledAt < intervalMs) return;
    sampledAt = now;
    update();
  };
  return {
    getState: store.getState,
    getInitialState: store.getInitialState,
    subscribe(listener) {
      const unsubscribe = store.subscribe(listener);
      if (++subscribers === 1) {
        update();
        frame = requestAnimationFrame(sample);
        sleep = wakeOn?.(update);
      }
      return () => {
        unsubscribe();
        if (--subscribers === 0) {
          cancelAnimationFrame(frame);
          sleep?.();
          sleep = undefined;
        }
      };
    },
  };
}
