import {
  type AnimatorState,
  AnimatorStateComponent,
} from '@ecs/components/rendering/AnimatorStateComponent';
import { AnimGraphComponent } from '@ecs/components/rendering/AnimGraphComponent';
import { ClipEffectsComponent } from '@ecs/components/rendering/ClipEffectsComponent';
import { World } from '@ecs/core/ecs/World';
import { clipPickOf, playClip, playGraph } from '@ecs/entities/clipPlayback';
import type { AnimGraphDef } from '@animation/graph/graph';
import { HGRP_ANIMATOR_SCHEMA_VERSION, type HGRPAnimatorFile } from '@hgrp/formats/animator';
import { animatorGraph, characterInfoController, hgrpAnimatorStates } from '@hgrp/readers/animator';
import { singleClipGraph } from '@animation/graph/singleClip';
import { clipSourceOf } from '@animation/graph/clipSource';
import { type AnimPlayback, AnimGraphInstance, compileAnimGraph } from '@animation/graph/program';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';

import type { HGRPStageCharacter } from './characters';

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
  if (file.schemaVersion !== HGRP_ANIMATOR_SCHEMA_VERSION) {
    console.warn(
      `[hgrp] ${character.label}: animator.json schema ${file.schemaVersion}, expected 1 ` +
        `(re-run scripts/hgrp/convert.mjs); props play no clips`,
    );
    return;
  }
  const byClip = hgrpAnimatorStates(file);
  // animator.json is the Character Info controller, which drives a display model without the
  // face rig (CharUIModelMono)
  entity.addComponent(world.createComponent(AnimatorStateComponent, { byClip, faceRig: false }));
  const controller = characterInfoController(file);
  if (controller) {
    entries.set(character.assetId, controller.entry);
    controllers.set(character.assetId, compileAnimGraph(animatorGraph(controller)));
  }
}

// The state each character's Character Info opens in, and its controller compiled, by asset id
const entries = new Map<string, string>();
const controllers = new Map<string, ReturnType<typeof compileAnimGraph>>();

// A clip played by hand as the Animator state `state` when it is one: its props play over it,
// and whatever hangs off the state follows it
function pickedGraph(clip: string, state: AnimatorState | undefined, loop: boolean): AnimGraphDef {
  return singleClipGraph(clip, {
    loop,
    state: state && {
      path: state.path,
      overlays: state.layers,
      motionLoops: state.loop,
      speed: state.speed,
    },
  });
}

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
  if (!program || !playback || !character.entity) return false;
  playGraph(character.entity, new AnimGraphInstance(program));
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
  const entity = character.entity;
  if (!entity) return;
  const loop = options.loop ?? clipPickOf(entity)?.loop ?? true;
  const states = animatorOf(character)?.statesOf(clip) ?? [];
  const state =
    options.state === undefined
      ? states[0]
      : (states.find((candidate) => candidate.path === options.state) ?? states[0]);
  playClip(
    entity,
    pickedGraph(clip, state, loop),
    { clip, state: state?.path, loop },
    options.elapsed ?? 0,
  );
}

/** Runs or pauses the character's playback clocks. */
export function setHGRPPlaying(character: HGRPStageCharacter, playing: boolean): void {
  const playback = playbackOf(character);
  if (playback) playback.playing = playing;
}

/** Plays nothing: the bind pose. */
export function stopHGRPPlayback(character: HGRPStageCharacter): void {
  if (character.entity) playGraph(character.entity, undefined);
}

/**
 * Whether the character's playback loops: a pick's own setting, else the playing state's (the
 * controller decides by its transitions).
 */
export function hgrpPlaybackLoops(character: HGRPStageCharacter): boolean {
  return (
    (character.entity && clipPickOf(character.entity)?.loop) ??
    hgrpPlayingNow(character)?.loop ??
    true
  );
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

/**
 * Attaches the prop clips every state of `clipName` plays, so a state choice swaps them in at
 * once; a clip no state plays brings none.
 */
export function loadHGRPPropClips(character: HGRPStageCharacter, clipName: string): Promise<void> {
  const animator = animatorOf(character);
  if (!animator) return Promise.resolve();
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
  return clips.length > 0 ? AssetLoader.loadGLTFClips(character.assetId, clips) : Promise.resolve();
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
