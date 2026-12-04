import {
  type AnimatorState,
  AnimatorStateComponent,
} from '@ecs/components/rendering/AnimatorStateComponent';
import { AnimGraphComponent } from '@ecs/components/rendering/AnimGraphComponent';
import { ClipEffectsComponent } from '@ecs/components/rendering/ClipEffectsComponent';
import { World } from '@ecs/core/ecs/World';
import type { AnimGraphDef, AnimNodeDef } from '@renderer/animation/graph';
import { clipSourceOf } from '@renderer/animation/clipSource';
import {
  type AnimPlayback,
  AnimGraphInstance,
  compileAnimGraph,
} from '@renderer/animation/program';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';

import type { HGRPStageCharacter } from './characters';

// The character's Animator controller as scripts/hgrp/convert.mjs writes it (`animator.json`):
// every state that plays a clip, and what each mounted prop's own Animator plays in the state
// of the same path. The client plays one state hash on the character's Animator and on every
// prop's; a prop clip is its own animation on the prop's own clock, attached to the character
// model as `props/<mount>/<clip>` (clips/props/<mount>/<clip>.glb).
export interface HGRPAnimatorFile {
  schemaVersion: 1;
  // The state Character Info opens in (the overview entrance), by full path
  entry: string | null;
  parameters: { name: string; hash: number; type: string; default: number | boolean }[];
  states: {
    path: string;
    clip: string;
    loop: boolean;
    speed: number;
    // The exit-time transition the state leaves by when it ends on its own
    next?: {
      state: string;
      exitTime: number;
      duration: number;
      fixedDuration: boolean;
      offset: number;
    };
    // The prop Animators that have a state of this path; `clip` null where it plays none
    props: { mount: string; clip: string | null; loop: boolean; speed: number }[];
  }[];
}

function animatorOf(character: HGRPStageCharacter): AnimatorStateComponent | undefined {
  const entity = character.entity;
  return entity?.tryGetComponent(AnimatorStateComponent);
}

/** Reads animator.json onto the character entity; a character without one plays bare clips. */
export async function attachHGRPAnimator(
  world: World,
  character: HGRPStageCharacter,
): Promise<void> {
  const { animatorUrl } = character.source;
  const entity = character.entity;
  if (!animatorUrl || !entity) return;
  const response = await fetch(animatorUrl);
  if (!response.ok) throw new Error(`${animatorUrl}: HTTP ${response.status}`);
  const file = (await response.json()) as HGRPAnimatorFile;
  if (file.schemaVersion !== 1) {
    console.warn(
      `[hgrp] ${character.label}: animator.json schema ${file.schemaVersion}, expected 1 ` +
        `(re-run scripts/hgrp/convert.mjs); props play no clips`,
    );
    return;
  }
  const byClip = new Map<string, AnimatorState[]>();
  for (const state of file.states) {
    const layers = state.props.flatMap(({ clip, loop, speed }) =>
      clip === null ? [] : [{ clip, loop, speed }],
    );
    const list = byClip.get(state.clip) ?? [];
    list.push({
      path: state.path,
      clip: state.clip,
      loop: state.loop,
      speed: state.speed,
      layers,
      exit: state.next && {
        state: state.next.state,
        exitTime: state.next.exitTime,
        duration: state.next.duration,
        fixedDuration: state.next.fixedDuration,
        offset: state.next.offset,
      },
    });
    byClip.set(state.clip, list);
  }
  // animator.json is the Character Info controller, which drives a display model without the
  // face rig (CharUIModelMono)
  entity.addComponent(world.createComponent(AnimatorStateComponent, { byClip, faceRig: false }));
  if (file.entry) {
    entries.set(character.assetId, file.entry);
    controllers.set(character.assetId, compileAnimGraph(controllerGraph(file, file.entry)));
  }
}

// The state each character's Character Info opens in, and its controller compiled, by asset id
const entries = new Map<string, string>();
const controllers = new Map<string, ReturnType<typeof compileAnimGraph>>();

// A state of the controller: its clip, with its props' clips over it on the state's clock
function stateNode(state: AnimatorState, loop: boolean): AnimNodeDef {
  return {
    kind: 'clip',
    clip: state.clip,
    loop,
    speed: state.speed ?? 1,
    overlays: state.layers,
  };
}

/**
 * The Character Info controller as a graph: every state that plays a clip, and the exit-time
 * transitions between them (a duration not `fixedDuration` is a fraction of the state left).
 */
function controllerGraph(file: HGRPAnimatorFile, entry: string): AnimGraphDef {
  const states: Record<string, AnimNodeDef> = {};
  for (const state of file.states) {
    states[state.path] = stateNode(
      {
        ...state,
        layers: state.props.flatMap(({ clip, loop, speed }) =>
          clip === null ? [] : [{ clip, loop, speed }],
        ),
      },
      state.loop,
    );
  }
  return {
    name: 'Character Info',
    root: {
      kind: 'stateMachine',
      entry,
      states,
      transitions: file.states.flatMap(({ path, next }) =>
        next
          ? [
              {
                from: path,
                to: next.state,
                exitTime: next.exitTime,
                duration: next.duration,
                relative: !next.fixedDuration,
                offset: next.offset,
              },
            ]
          : [],
      ),
    },
  };
}

/**
 * A clip played by hand: as the Animator state `state` when it is one (its props play over it,
 * and whatever hangs off the state follows it), else bare. Looped by playback, a state whose
 * motion does not loop is entered again at its end — its clock, which its effects and props run
 * on, starts over — while a looping motion runs on.
 */
function pickedGraph(clip: string, state: AnimatorState | undefined, loop: boolean): AnimGraphDef {
  if (!state) return { name: clip, root: { kind: 'clip', clip, loop } };
  return {
    name: clip,
    root: {
      kind: 'stateMachine',
      entry: state.path,
      states: { [state.path]: stateNode(state, loop && state.loop) },
      transitions:
        loop && !state.loop ? [{ from: state.path, to: state.path, exitTime: 1, duration: 0 }] : [],
    },
  };
}

// What each character was given to play by hand; absent while it plays its controller
interface HGRPPick {
  clip: string;
  state: string | undefined;
  loop: boolean;
}
const picks = new WeakMap<HGRPStageCharacter, HGRPPick>();

function playbackOf(character: HGRPStageCharacter): AnimGraphComponent | undefined {
  return character.entity?.tryGetComponent(AnimGraphComponent);
}

/**
 * What the character's graph plays as it stands now — after a pick made since the last frame
 * too, which AnimGraphComponent.current reports only once the frame has evaluated it.
 */
export function hgrpPlayingNow(character: HGRPStageCharacter): AnimPlayback | undefined {
  const graph = playbackOf(character)?.graph;
  const model = assetRegistry.getAssetDescriptor<'gltf'>(character.assetId)?.rawData as
    | GLTFModel
    | undefined;
  return graph && model ? graph.current(clipSourceOf(model)) : undefined;
}

/**
 * The clips Character Info plays on its own from its entrance on: the entrance state's, then
 * each one its exit-time transition enters, until a state that waits (an idle) — empty for a
 * character without an Animator entrance.
 */
export function hgrpEntranceClips(character: HGRPStageCharacter): string[] {
  const animator = animatorOf(character);
  const clips: string[] = [];
  const seen = new Set<string>();
  for (
    let state = animator?.stateAt(entries.get(character.assetId) ?? '');
    state && !seen.has(state.path);
    state = state.exit && animator!.stateAt(state.exit.state)
  ) {
    seen.add(state.path);
    if (!clips.includes(state.clip)) clips.push(state.clip);
  }
  return clips;
}

/**
 * Starts the character's Character Info entrance: its controller from the entry state, which
 * runs on through its exit-time transitions. Their clips attach as they load
 * (hgrpEntranceClips). Returns false for a character without an Animator entrance.
 */
export function playHGRPAnimatorEntrance(character: HGRPStageCharacter): boolean {
  const program = controllers.get(character.assetId);
  const playback = playbackOf(character);
  if (!program || !playback) return false;
  picks.delete(character);
  playback.graph = new AnimGraphInstance(program);
  playback.playing = true;
  return true;
}

/**
 * Plays `clip` by hand, its clock at `elapsed`: as `state` (a controller path) or its first
 * Animator state when it is one, looped or held at its end — by default as the previous pick
 * was, and looped after the controller. Leaves the playing/paused choice as it is.
 */
export function playHGRPClip(
  character: HGRPStageCharacter,
  clip: string,
  options: { loop?: boolean; state?: string; elapsed?: number } = {},
): void {
  const playback = playbackOf(character);
  if (!playback) return;
  const loop = options.loop ?? picks.get(character)?.loop ?? true;
  const states = animatorOf(character)?.statesOf(clip) ?? [];
  const state =
    options.state === undefined
      ? states[0]
      : (states.find((candidate) => candidate.path === options.state) ?? states[0]);
  picks.set(character, { clip, state: state?.path, loop });
  const graph = new AnimGraphInstance(compileAnimGraph(pickedGraph(clip, state, loop)));
  graph.seek(options.elapsed ?? 0);
  playback.graph = graph;
}

/** Runs or pauses the character's playback clocks. */
export function setHGRPPlaying(character: HGRPStageCharacter, playing: boolean): void {
  const playback = playbackOf(character);
  if (playback) playback.playing = playing;
}

/** Plays nothing: the bind pose. */
export function stopHGRPPlayback(character: HGRPStageCharacter): void {
  const playback = playbackOf(character);
  picks.delete(character);
  if (playback) playback.graph = undefined;
}

/**
 * Whether the character's playback loops: a pick's own setting, else the playing state's (the
 * controller decides by its transitions).
 */
export function hgrpPlaybackLoops(character: HGRPStageCharacter): boolean {
  return picks.get(character)?.loop ?? hgrpPlayingNow(character)?.loop ?? true;
}

/**
 * Plays on what the character plays now as a pick of its clip, from where it is, looped or
 * held: a controller no longer moves on to another state.
 */
export function pickHGRPPlayingClip(
  character: HGRPStageCharacter,
  loop = hgrpPlaybackLoops(character),
): void {
  const current = hgrpPlayingNow(character);
  if (!current) return;
  playHGRPClip(character, current.clip.name, {
    loop,
    state: current.state,
    elapsed: current.elapsed,
  });
}

const propLoads = new Map<string, Promise<void>>();

/**
 * Attaches the prop clips every state of `clipName` plays, so a state choice swaps them in at
 * once; a clip no state plays brings none.
 */
export function loadHGRPPropClips(character: HGRPStageCharacter, clipName: string): Promise<void> {
  const animator = animatorOf(character);
  if (!animator) return Promise.resolve();
  const key = `${character.assetId}\n${clipName}`;
  let load = propLoads.get(key);
  if (!load) {
    const names = new Set(
      animator.statesOf(clipName).flatMap((state) => state.layers.map((layer) => layer.clip)),
    );
    const clips = [...names].flatMap((name) => {
      const url = character.source.propClipUrls[name];
      if (!url) {
        console.warn(`[hgrp] ${character.label}: prop clip ${name} is not in the asset set`);
        return [];
      }
      return [{ name, url }];
    });
    load =
      clips.length > 0 ? AssetLoader.loadGLTFClips(character.assetId, clips) : Promise.resolve();
    load.catch(() => propLoads.delete(key));
    propLoads.set(key, load);
  }
  return load;
}

/** Whether `clipName` plays as a state of the character's own Animator (Character Info). */
export function isHGRPAnimatorClip(character: HGRPStageCharacter, clipName: string): boolean {
  return (animatorOf(character)?.statesOf(clipName).length ?? 0) > 0;
}

/**
 * The states that play `clipName`, by controller path, the one it plays as, and whether the
 * choice shows: whether the states differ in what the clip brings with it — the props' clips
 * and the effects. States that share a clip mostly differ only in where they lead on, which a
 * picked clip never follows.
 */
export function hgrpClipStates(
  character: HGRPStageCharacter,
  clipName: string,
): { names: string[]; chosen: number; distinct: boolean } {
  const animator = animatorOf(character);
  if (!animator) return { names: [], chosen: 0, distinct: false };
  const states = animator.statesOf(clipName);
  const effects = character.entity?.tryGetComponent(ClipEffectsComponent);
  const plays = (state: AnimatorState) =>
    JSON.stringify([state.layers, effects?.triggersOf(clipName, state.path) ?? []]);
  return {
    names: states.map((state) => state.path),
    chosen: Math.max(
      0,
      states.findIndex((state) => state.path === hgrpPlayingNow(character)?.state),
    ),
    distinct: new Set(states.map(plays)).size > 1,
  };
}

/**
 * Plays `clipName` on the character as one of the states that share it: its index, or its
 * controller path or a dotted tail of it (`Weapon.FromEquip`). Throws on a state the clip does
 * not have. The props and the effects (ClipEffectSystem) follow the same state.
 */
export function chooseHGRPClipState(
  character: HGRPStageCharacter,
  clipName: string,
  state: number | string,
): void {
  const animator = animatorOf(character);
  if (!animator) return;
  const names = animator.statesOf(clipName).map((entry) => entry.path);
  if (names.length === 0) return;
  const index =
    typeof state === 'number'
      ? state
      : names.findIndex((name) => name === state || name.endsWith(`.${state}`));
  if (index < 0 || index >= names.length) {
    throw new Error(
      `[hgrp] ${character.label}: clip ${clipName} has no state ${JSON.stringify(state)}; ` +
        `one of: ${names.map((name, i) => `${i} ${name}`).join(', ')}`,
    );
  }
  const playback = hgrpPlayingNow(character);
  playHGRPClip(character, clipName, {
    loop: hgrpPlaybackLoops(character),
    state: names[index],
    elapsed: playback?.clip.name === clipName ? playback.elapsed : 0,
  });
}
