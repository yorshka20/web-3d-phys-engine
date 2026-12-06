import type { AnimGraphDef, AnimOverlayDef } from './graph';

/** The state a single clip plays as: a named state with overlays on its clock. */
export interface SingleClipState {
  path: string;
  overlays?: readonly AnimOverlayDef[];
  // Whether the state's own motion loops
  motionLoops: boolean;
  speed?: number;
}

/**
 * A graph that plays one clip, looped or held at its end, bare or as `state`. Looped, a state
 * whose motion does not loop is entered again at its end, so its clock — which whatever hangs
 * off the state runs on — starts over, while a looping motion runs on.
 */
export function singleClipGraph(
  clip: string,
  options: { loop: boolean; state?: SingleClipState },
): AnimGraphDef {
  const { loop, state } = options;
  if (!state) return { name: clip, root: { kind: 'clip', clip, loop } };
  return {
    name: clip,
    root: {
      kind: 'stateMachine',
      entry: state.path,
      states: {
        [state.path]: {
          kind: 'clip',
          clip,
          loop: loop && state.motionLoops,
          speed: state.speed ?? 1,
          overlays: state.overlays,
        },
      },
      transitions:
        loop && !state.motionLoops
          ? [{ from: state.path, to: state.path, exitTime: 1, duration: 0 }]
          : [],
    },
  };
}
