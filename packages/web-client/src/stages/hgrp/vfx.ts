import {
  ClipEffectsComponent,
  type ClipEffectState,
} from '@ecs/components/rendering/ClipEffectsComponent';
import {
  ENTITY_ROOT_HELPER,
  EntityRenderVfxComponent,
} from '@ecs/components/rendering/EntityRenderVfxComponent';
import { ParticleEffectComponent } from '@ecs/components/rendering/ParticleEffectComponent';
import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import { World } from '@ecs/core/ecs/World';
import { PARTICLE_STEP } from '@ecs/systems/rendering/particles/ParticleEffectSimulation';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import { gltfNodePaths } from '@renderer/assets/gltfAnimations';
import type { HGRPVfxDisplayConfig, HGRPVfxTriggers } from '@renderer/assets/vfx/types';
import { afterPresentedFrames } from '@renderer/frame/presented';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';

import type { HGRPStageCharacter } from './characters';
import {
  type LoadedEntityVfx,
  loadEntityVfx,
  type LoadedVfxEffect,
  loadVfxEffect,
  type VfxLibrary,
} from './vfxLibrary';

// The effects a character's clips bring (`<actor>/vfx.json`, scripts/hgrp/vfx.mjs): its
// triggers become the character entity's ClipEffectsComponent, which ClipEffectSystem plays
// whenever a clip starts, and the effects a clip names are loaded when the clip is attached
// (loadHGRPCharacter, ensureHGRPClip) — every clip is attached before it can play, so its
// effects are there from its first frame.
//
// Of the states that share a clip (laevat's overview_to_weapon from the equip page or from the
// overview), the first one's effects play unless another is chosen (chooseHGRPClipState); the
// effects of every state are loaded with the clip, so a choice swaps them in at once.

// Frames the ready signal waits at most for the effects to catch up with their clips
const CATCH_UP_FRAMES = 120;

let library: VfxLibrary | undefined;
const triggerLoads = new Map<string, Promise<HGRPVfxTriggers | undefined>>();
// Effect loads in flight; the automation's ready signal waits for them
const pending = new Set<Promise<void>>();

export function setHGRPVfxLibrary(next: VfxLibrary): void {
  library = next;
}

function triggersOf(character: HGRPStageCharacter): Promise<HGRPVfxTriggers | undefined> {
  const { vfxUrl } = character.source;
  if (!vfxUrl) return Promise.resolve(undefined);
  let load = triggerLoads.get(character.assetId);
  if (!load) {
    load = fetch(vfxUrl)
      .then((response) => {
        if (!response.ok) throw new Error(`${vfxUrl}: HTTP ${response.status}`);
        return response.json() as Promise<HGRPVfxTriggers>;
      })
      .then((triggers) => {
        if (triggers.schemaVersion !== 2) {
          console.warn(
            `[hgrp] ${character.label}: vfx.json schema ${triggers.schemaVersion}, expected 2 ` +
              `(re-run scripts/hgrp/vfx.mjs --triggers-only); no effects`,
          );
          return undefined;
        }
        return triggers;
      });
    load.catch(() => triggerLoads.delete(character.assetId));
    triggerLoads.set(character.assetId, load);
  }
  return load;
}

function clipEffectsOf(character: HGRPStageCharacter): ClipEffectsComponent | undefined {
  const entity = character.entity;
  return entity?.hasComponent(ClipEffectsComponent.componentName)
    ? entity.getComponent<ClipEffectsComponent>(ClipEffectsComponent.componentName)
    : undefined;
}

/**
 * Gives the character's entity its clip effects: each clip's triggers with their nodes
 * resolved on the loaded model. A trigger on a node the model lacks is dropped with a warning.
 *
 * It also gives the entity the EntityRenderHelpers the triggers' effects play their entity
 * render VFX on, on the clip clock: the character's own, on its root, and one on each mount's
 * root (CharUIModelMono loads every deco item and static weapon as a prefab of its own, each
 * with its helper beside its Animator), each owning its prefab's renderers. A trigger hung on
 * its Animator's own object (no mount point) follows that helper.
 */
export async function attachHGRPVfx(
  world: World,
  character: HGRPStageCharacter,
  model: GLTFModel,
): Promise<void> {
  const entity = character.entity;
  const triggers = await triggersOf(character);
  if (!entity || !triggers || !model.nodes || !model.roots) return;
  const paths = gltfNodePaths(model.nodes, model.roots);
  const nodeOf = (path: string) => (path === '' ? model.roots![0] : paths.get(path));
  const instanceHelpers: number[] = [];
  for (const mount of character.mounts) {
    const root = paths.get(mount.path);
    if (root !== undefined)
      for (const instance of mount.instances) instanceHelpers[instance] = root;
  }
  const byClip = new Map<string, ClipEffectState[]>();
  for (const [clip, states] of Object.entries(triggers.byClip)) {
    if (states.length === 0) continue;
    byClip.set(
      clip,
      states.map(({ state, effects }) => ({
        name: state,
        triggers: effects.flatMap((trigger) => {
          const node = nodeOf(trigger.node);
          if (node === undefined) {
            console.warn(
              `[hgrp] ${character.label}: effect ${trigger.effect} mounts on missing node ${trigger.node}`,
            );
            return [];
          }
          return [
            {
              effect: trigger.effect,
              node,
              local: Float32Array.from(trigger.socket),
              // Animator triggers carry no offset (AnimatorBehaviourPlayEffect passes zero)
              follow: {
                rotation: trigger.followRotation,
                scale: trigger.followScale,
                offset: [0, 0, 0],
              },
              stationary: trigger.stationary,
              animatorScale: trigger.animatorScale,
              finishOnExit: trigger.finishWhenExit || trigger.finishWhenTransition,
              rendererHelper:
                trigger.mountPoint !== null
                  ? undefined
                  : trigger.node === ''
                    ? ENTITY_ROOT_HELPER
                    : node,
            },
          ];
        }),
      })),
    );
  }
  entity.addComponent(world.createComponent(ClipEffectsComponent, { byClip }));
  const vfx = world.createComponent(EntityRenderVfxComponent, {
    clock: { kind: 'clip', host: entity.id },
  }) as EntityRenderVfxComponent;
  vfx.instanceHelpers = Array.from(instanceHelpers, (helper) => helper ?? ENTITY_ROOT_HELPER);
  entity.addComponent(vfx);
}

/**
 * Loads the effects `clipName` brings on `character` into its clip effects. Never rejects: an
 * effect that fails to load is logged and left out, the clip plays without it.
 */
export function prepareHGRPClipVfx(character: HGRPStageCharacter, clipName: string): Promise<void> {
  const clips = clipEffectsOf(character);
  const states = clips?.statesOf(clipName) ?? [];
  if (!clips || states.length === 0 || !library) return Promise.resolve();
  const vfx = library;
  const names = [
    ...new Set(states.flatMap((state) => state.triggers.map((trigger) => trigger.effect))),
  ].filter((name) => !clips.effects.has(name));
  // Effects whose triggers follow a helper play their entity render VFX there
  const onHelper = new Set(
    states.flatMap((state) =>
      state.triggers.flatMap((trigger) =>
        trigger.rendererHelper !== undefined ? [trigger.effect] : [],
      ),
    ),
  );
  const host = character.entity?.hasComponent(EntityRenderVfxComponent.componentName)
    ? character.entity.getComponent<EntityRenderVfxComponent>(
        EntityRenderVfxComponent.componentName,
      )
    : undefined;
  const load = Promise.all(
    names.map((name) =>
      loadVfxEffect(vfx, name)
        .then(async ({ effect, resources, materials }) => {
          if (host && onHelper.has(name)) await loadRendererVfx(character, host, effect.entityVfx);
          clips.effects.set(name, { effect, resources });
          for (const line of materials.undrawnMeshRenderers) {
            console.log(`[hgrp] effect ${name}: mesh renderer ${line}; not drawn`);
          }
        })
        .catch((error: unknown) => {
          console.error(`[hgrp] ${character.label}: effect ${name} failed to load`, error);
        }),
    ),
  ).then(() => undefined);
  pending.add(load);
  void load.finally(() => pending.delete(load));
  return load;
}

// Registered before the effect that plays them is added, so they show from its first frame
async function loadRendererVfx(
  character: HGRPStageCharacter,
  host: EntityRenderVfxComponent,
  names: readonly string[],
): Promise<void> {
  const vfx = library!;
  await Promise.all(
    names
      .filter((name) => !host.effects.has(name))
      .map((name) =>
        loadEntityVfx(vfx, name)
          .then(({ asset }) => host.register(asset))
          .catch((error: unknown) => {
            console.error(`[hgrp] ${character.label}: entity effect ${name} failed to load`, error);
          }),
      ),
  );
}

/** The effects the character's display config plays (vfx.json), undefined without one. */
export async function hgrpVfxDisplayConfig(
  character: HGRPStageCharacter,
): Promise<HGRPVfxDisplayConfig | undefined> {
  return (await triggersOf(character))?.displayConfig;
}

// A load the automation's ready signal waits for, failed or not
function tracked<T>(load: Promise<T>): Promise<T> {
  const settled = load.then(
    () => undefined,
    () => undefined,
  );
  pending.add(settled);
  void settled.finally(() => pending.delete(settled));
  return load;
}

/** Loads a cooked effect by name; the automation's ready signal waits for it. */
export function loadHGRPEffect(name: string): Promise<LoadedVfxEffect> {
  if (!library) return Promise.reject(new Error(`[hgrp] effect ${name}: no effect library`));
  return tracked(loadVfxEffect(library, name));
}

/** Loads a cooked entity render VFX by name; the automation's ready signal waits for it. */
export function loadHGRPEntityEffect(name: string): Promise<LoadedEntityVfx> {
  if (!library) return Promise.reject(new Error(`[hgrp] entity effect ${name}: no effect library`));
  return tracked(loadEntityVfx(library, name));
}

/** The name of the clip the character's skeleton plays, '' before it has one. */
export function hgrpPlayingClip(character: HGRPStageCharacter): string {
  const skeleton = character.entity?.getComponent<SkeletonComponent>(
    SkeletonComponent.componentName,
  );
  const model = assetRegistry.getAssetDescriptor<'gltf'>(character.assetId)?.rawData as
    | GLTFModel
    | undefined;
  return (skeleton && model?.animations?.[skeleton.clipIndex]?.name) || '';
}

/** The states that play `clipName` on the character, and the one it plays as. */
export function hgrpClipStates(
  character: HGRPStageCharacter,
  clipName: string,
): { names: string[]; chosen: number } {
  const clips = clipEffectsOf(character);
  if (!clips) return { names: [], chosen: 0 };
  return {
    names: clips.statesOf(clipName).map((state) => state.name),
    chosen: clips.stateOf(clipName),
  };
}

/**
 * Plays `clipName` on the character as one of the states that share it: its index, or its
 * controller path or a dotted tail of it (`Weapon.FromEquip`). Throws on a state the clip does
 * not have; a clip that brings no effects has no states and takes no choice.
 */
export function chooseHGRPClipState(
  character: HGRPStageCharacter,
  clipName: string,
  state: number | string,
): void {
  const clips = clipEffectsOf(character);
  const names = clips?.statesOf(clipName).map((entry) => entry.name) ?? [];
  if (!clips || names.length === 0) return;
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
  clips.chooseState(clipName, index);
}

/**
 * Drops every effect the character carries; the next frame spawns its playing clip's effects
 * afresh, with nothing left over from a clip before, and settles its weapon on the clip's start.
 */
export function restartHGRPVfx(character: HGRPStageCharacter): void {
  const clips = clipEffectsOf(character);
  if (clips) clips.restart = true;
  character.weapon?.display.restart();
}

// Whether every clip effect has been brought to its clip's playhead
function vfxCaughtUp(world: World): boolean {
  for (const host of world.getEntitiesWithComponents([ClipEffectsComponent])) {
    const clips = host.getComponent<ClipEffectsComponent>(ClipEffectsComponent.componentName);
    if (clips.restart) return false;
  }
  for (const entity of world.getEntitiesWithComponents([ParticleEffectComponent])) {
    const fx = entity.getComponent<ParticleEffectComponent>(ParticleEffectComponent.componentName);
    if (fx.clock.kind !== 'clip') continue;
    const host = world.getEntityById(fx.clock.host);
    const skeleton = host?.getComponent<SkeletonComponent>(SkeletonComponent.componentName);
    if (!skeleton) continue;
    if (!fx.simulation) return false;
    const target = Math.max(0, skeleton.elapsed - fx.startTime);
    if (Math.abs(target - fx.time) > PARTICLE_STEP) return false;
  }
  return true;
}

/**
 * Resolves once the effect loads in flight have landed and every effect has been simulated to
 * its clip's playhead (a far seek catches up over a few frames), so a picture taken after it
 * shows the effects the paused clip holds.
 */
export async function hgrpVfxSettled(world: World): Promise<void> {
  while (pending.size > 0) await Promise.all(pending);
  for (let frame = 0; frame < CATCH_UP_FRAMES && !vfxCaughtUp(world); frame++) {
    await afterPresentedFrames(1);
  }
}
