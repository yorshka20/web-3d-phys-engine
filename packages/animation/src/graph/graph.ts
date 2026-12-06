/**
 * An animation graph's definition: plain data, owned by the renderer so the graph's vocabulary
 * does not depend on who drives it. `compileAnimGraph` (program.ts) checks it once and turns it
 * into an `AnimProgram`; an `AnimGraphInstance` runs one per entity.
 *
 * A clip is named, not indexed: a model's clips attach after it loads, so a graph is written
 * before any of its clips exist and resolves them by name every frame.
 */

export type AnimParamType = 'float' | 'bool' | 'trigger';

export interface AnimParamDef {
  type: AnimParamType;
  default?: number | boolean;
}

/** A prop's own Animator in a state: a clip played on the state's clock over the body's pose. */
export interface AnimOverlayDef {
  clip: string;
  loop: boolean;
  speed: number;
}

export interface AnimClipNodeDef {
  kind: 'clip';
  clip: string;
  // Whether the clip wraps at its end; it holds its last frame otherwise. Default true.
  loop?: boolean;
  // Clip seconds per second of the enclosing clock. Default 1.
  speed?: number;
  // Overlays override the nodes they key within this clip's contribution
  overlays?: readonly AnimOverlayDef[];
  // In a layer: plays at the normalized time the graph's root stands at on this phase curve
  // (an Animator parameter, by name) — the curve's value on the clip the root plays now, its
  // fraction — rather than on its own clock, which it keeps while that clip lacks the curve.
  // A layer that adds a cycle's character to the root's cycle stays in step with it this way.
  phase?: string;
}

export interface AnimBlend1dNodeDef {
  kind: 'blend1d';
  param: string;
  // Ascending by `at`; the parameter blends the two children it falls between, linearly
  children: readonly { at: number; node: AnimNodeDef }[];
  // Plays the children (clips) in phase: each at the time where this phase curve of its own
  // (an Animator parameter, by name) has the value of the clock's normalized time, or at that
  // normalized time of its own length where it has no such curve. Clips of different lengths —
  // a walk and a run cycle — then put the same foot down together while they blend.
  sync?: string;
}

/**
 * One of several clips that play the same move from different points of a cycle — a stop
 * from either foot — picked when its state is entered: through a transition that syncs on a
 * phase curve, the clip that reaches the phase the source stood at soonest, from that point;
 * otherwise, or when none reaches it, the first from its start. The pick holds while the
 * state plays. A select node is a state's own node, never inside a blend.
 */
export interface AnimSelectNodeDef {
  kind: 'select';
  children: readonly AnimClipNodeDef[];
}

/**
 * A state that plays nothing (an Animator state without a motion): it adds nothing to the
 * pose, so its share of the pose is the bind pose, as an Animator writing default values has
 * it. It has no length — a transition out of it can neither wait for an exit time nor last a
 * fraction of it — and is entered at once.
 */
export interface AnimEmptyNodeDef {
  kind: 'empty';
}

export interface AnimStateMachineDef {
  kind: 'stateMachine';
  entry: string;
  states: Readonly<Record<string, AnimNodeDef>>;
  transitions: readonly AnimTransitionDef[];
}

export type AnimNodeDef =
  | AnimClipNodeDef
  | AnimBlend1dNodeDef
  | AnimSelectNodeDef
  | AnimEmptyNodeDef
  | AnimStateMachineDef;

export type AnimCompare = '>' | '<' | '>=' | '<=' | '==' | '!=';

export type AnimCondition =
  | { param: string; op: AnimCompare; value: number | boolean }
  | { trigger: string }
  // A curve (an Animator parameter, by name) of what the source state plays — its heaviest
  // clip, where it is now; never holds while that clip does not carry the curve
  | { curve: string; op: AnimCompare; value: number };

export interface AnimTransitionDef {
  // A state name, or '*' for any state other than `to`
  from: string;
  to: string;
  // All must hold; a transition needs at least one condition or an exit time
  when?: readonly AnimCondition[];
  // Normalized time of `from` (its played length; > 1 counts loops) at or past which it may fire
  exitTime?: number;
  // Crossfade length: seconds, or a fraction of `from`'s length when `relative`
  duration: number;
  relative?: boolean;
  // Normalized time of `to` it enters at. Default 0.
  offset?: number;
  // Enters `to` in step with `from` on this phase curve (an Animator parameter, by name): at
  // the value the curve has on what `from` plays (its heaviest clip), which a blend synced on
  // the same curve takes as its phase and a clip or a select as the first time its own curve
  // passes it. `offset` applies where `to` never reaches that phase.
  sync?: string;
  // Cuts to `to` at once and asks the pose to inertialize over `duration` instead of
  // crossfading (AnimGraphInstance.takeInertialization): for a transition that cuts a motion
  // short, where blending in the target from its first frame drops the source's momentum
  inertial?: boolean;
}

/**
 * A layer's weight: a constant, or read off the root's pose — `offset + scale · v` clamped to
 * 0..1, `v` the blended value of an Animator curve over what the root plays (0 on a clip that
 * lacks it, the parameter's default).
 */
export type AnimLayerWeight = number | { curve: string; scale?: number; offset?: number };

/**
 * A pose played over the root's: `additive` adds each of its clips' difference from the clip's
 * additive reference pose (AnimationClip.additiveReference), its weights scaled by the layer's.
 * A layer runs on the graph's parameters and clock; its state machines are the graph's like
 * the root's.
 */
export interface AnimLayerDef {
  name: string;
  blending: 'additive';
  root: AnimNodeDef;
  // Default 1
  weight?: AnimLayerWeight;
}

export interface AnimGraphDef {
  name: string;
  params?: Readonly<Record<string, AnimParamDef>>;
  root: AnimNodeDef;
  // Over the root, in order
  layers?: readonly AnimLayerDef[];
}
