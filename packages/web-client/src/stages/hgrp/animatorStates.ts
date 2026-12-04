import {
  type AnimatorState,
  AnimatorStateComponent,
} from '@ecs/components/rendering/AnimatorStateComponent';
import { ClipEffectsComponent } from '@ecs/components/rendering/ClipEffectsComponent';
import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import { World } from '@ecs/core/ecs/World';
import type { GLTFModel } from '@renderer/assets/GltfModel';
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
  return entity?.hasComponent(AnimatorStateComponent.componentName)
    ? entity.getComponent<AnimatorStateComponent>(AnimatorStateComponent.componentName)
    : undefined;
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
  entity.addComponent(world.createComponent(AnimatorStateComponent, { byClip }));
  if (file.entry) entries.set(character.assetId, file.entry);
}

// The state each character's Character Info opens in, by asset id
const entries = new Map<string, string>();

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
 * Starts the character's Character Info entrance: its entry state, followed through its
 * exit-time transitions (SkeletalAnimationSystem). The clips must be attached
 * (hgrpEntranceClips). Returns false for a character without an Animator entrance.
 */
export function playHGRPAnimatorEntrance(
  character: HGRPStageCharacter,
  skeleton: SkeletonComponent,
  model: GLTFModel,
): boolean {
  const animator = animatorOf(character);
  const entry = entries.get(character.assetId);
  if (!animator || !entry) return false;
  const state = animator.enterState(entry);
  const clipIndex = (model.animations ?? []).findIndex((clip) => clip.name === state.clip);
  if (clipIndex < 0) throw new Error(`[hgrp] ${character.label}: ${state.clip} is not attached`);
  skeleton.clipIndex = clipIndex;
  skeleton.loop = state.loop;
  skeleton.next = undefined;
  skeleton.time = 0;
  skeleton.playing = true;
  animator.following = true;
  return true;
}

/** Stops following the state machine (a clip picked by hand); true when it was followed. */
export function stopHGRPAnimator(character: HGRPStageCharacter): boolean {
  const animator = animatorOf(character);
  const followed = animator?.following ?? false;
  if (animator) animator.following = false;
  return followed;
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
  const effects = character.entity?.hasComponent(ClipEffectsComponent.componentName)
    ? character.entity.getComponent<ClipEffectsComponent>(ClipEffectsComponent.componentName)
    : undefined;
  const plays = (state: AnimatorState) =>
    JSON.stringify([state.layers, effects?.triggersOf(clipName, state.path) ?? []]);
  return {
    names: states.map((state) => state.path),
    chosen: animator.indexOf(clipName),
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
  animator.chooseState(clipName, index);
}
