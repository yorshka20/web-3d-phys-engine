import { AnimGraphComponent } from '@ecs/components/rendering/AnimGraphComponent';
import type { AnimParamType } from '@animation/graph/graph';
import type { HGRPClipSource } from '@hgrp/assets/sources';
import { hgrpControlled, onHGRPControlChange } from '../../stages/hgrp/control';

/** The controlled character's locomotion state machine as it plays this frame. */
export interface ControlStateView {
  states: readonly string[];
  current: string;
  // Seconds the current state has played
  elapsed: number;
  // The crossfade into the current state (see AnimMachineView.fading)
  fading: { from: string | undefined; progress: number } | undefined;
  // The clip the current state plays (its heaviest), by its label in the clip index
  clip: string | undefined;
  clipTime: number;
  params: readonly { name: string; type: AnimParamType; value: number }[];
}

// A pool's labels by clip name, built once per pool: the view is read every frame
const labelsByPool = new WeakMap<readonly HGRPClipSource[], Map<string, string>>();
function clipLabels(pool: readonly HGRPClipSource[]): Map<string, string> {
  let labels = labelsByPool.get(pool);
  if (!labels) {
    labels = new Map(pool.map((clip) => [clip.name, clip.browse.label]));
    labelsByPool.set(pool, labels);
  }
  return labels;
}

const listeners = new Set<() => void>();
let view: ControlStateView | undefined;
let frame = 0;

function read(): ControlStateView | undefined {
  const controlled = hgrpControlled();
  const anim = controlled?.character.entity?.tryGetComponent(AnimGraphComponent);
  const machine = anim?.graph?.machine;
  if (!controlled || !anim?.graph || !machine) return undefined;
  const graph = anim.graph;
  const clipName = anim.current?.clip.name;
  return {
    states: machine.states,
    current: machine.current,
    elapsed: machine.elapsed,
    fading: machine.fading,
    clip: clipName && clipLabels(controlled.character.source.clips).get(clipName),
    clipTime: anim.current?.time ?? 0,
    params: [...graph.program.params].map(([name, { type }]) => ({
      name,
      type,
      value: graph.get(name),
    })),
  };
}

// The graph advances every frame on its own; this samples it once per frame while something
// displays it
function sample(): void {
  frame = requestAnimationFrame(sample);
  view = read();
  for (const listener of listeners) listener();
}

let releaseControl: (() => void) | undefined;

export function subscribeControlState(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    view = read();
    frame = requestAnimationFrame(sample);
    releaseControl = onHGRPControlChange(() => {
      view = read();
      for (const each of listeners) each();
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      cancelAnimationFrame(frame);
      releaseControl?.();
      releaseControl = undefined;
    }
  };
}

export function getControlState(): ControlStateView | undefined {
  return view;
}
