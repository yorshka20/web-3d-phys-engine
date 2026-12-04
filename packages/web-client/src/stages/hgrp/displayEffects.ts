import { EntityRenderVfxComponent } from '@ecs/components/rendering/EntityRenderVfxComponent';
import { ParticleEffectComponent } from '@ecs/components/rendering/ParticleEffectComponent';
import type { SocketFollow } from '@ecs/components/rendering/SocketComponent';
import { Entity } from '@ecs/core/ecs/Entity';
import { World } from '@ecs/core/ecs/World';
import { addEffectEntity } from '@ecs/systems/animation/effectEntity';
import type { WeaponDisplayEvent } from '@ecs/systems/animation/weaponDisplayState';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import { gltfNodePaths } from '@renderer/assets/gltfAnimations';
import type { HGRPVfxDisplayConfig, VfxDisplayEffect } from '@renderer/assets/vfx/types';
import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';

import type { HGRPStageCharacter } from './characters';
import { hgrpVfxDisplayConfig, loadHGRPEffect, loadHGRPEntityEffect } from './vfx';
import type { LoadedVfxEffect } from './vfxLibrary';

// The particle effects a character's display config plays outside its Animator
// (CharUIModelMono): the weapon change effects, fired when a weapon is put in its hands, and the
// max-potential effects, kept on while max potential is unlocked. Both are wall-clock effects in
// the client; here they run on a free clock, which the automation's frozen shader clock holds.

interface PlacedDisplayEffect {
  effect: string;
  node: number;
  local: Float32Array;
  follow: SocketFollow;
}

interface CharacterDisplayEffects {
  config: HGRPVfxDisplayConfig;
  weaponChange: PlacedDisplayEffect[];
  potential: PlacedDisplayEffect[];
  // Entities playing now
  changing: string[];
  potentialEntities: string[];
}

const byCharacter = new Map<string, CharacterDisplayEffects>();

function place(
  character: HGRPStageCharacter,
  model: GLTFModel,
  entries: readonly VfxDisplayEffect[],
): PlacedDisplayEffect[] {
  const paths = gltfNodePaths(model.nodes!, model.roots!);
  return entries.flatMap((entry) => {
    const node = entry.node === '' ? model.roots![0] : paths.get(entry.node);
    if (node === undefined) {
      console.warn(
        `[hgrp] ${character.label}: effect ${entry.effect} mounts on missing node ${entry.node}`,
      );
      return [];
    }
    return [
      {
        effect: entry.effect,
        node,
        local: Float32Array.from(entry.socket),
        follow: { rotation: entry.followRotation, scale: entry.followScale, offset: entry.offset },
      },
    ];
  });
}

/** The display config's effects resolved on the character's loaded model. */
export async function attachHGRPDisplayEffects(
  world: World,
  character: HGRPStageCharacter,
  model: GLTFModel,
): Promise<void> {
  const config = await hgrpVfxDisplayConfig(character);
  if (!config || !model.nodes || !model.roots) return;
  byCharacter.set(character.assetId, {
    config,
    weaponChange: place(character, model, config.weaponChange),
    potential: place(character, model, config.potential),
    changing: [],
    potentialEntities: [],
  });
  if (character.maxPotential) await setHGRPPotentialEffects(world, character, true);
  await attachHGRPWeaponVfx(world, character);
}

/** The character's weapon appear / disappear entity render VFX, if it has a display config. */
export function hgrpWeaponTransitions(
  character: HGRPStageCharacter,
): Pick<HGRPVfxDisplayConfig, 'weaponAppear' | 'weaponDisappear'> | undefined {
  return byCharacter.get(character.assetId)?.config;
}

async function spawn(
  world: World,
  character: HGRPStageCharacter,
  placed: readonly PlacedDisplayEffect[],
): Promise<string[]> {
  const host = character.entity;
  if (!host) return [];
  const loaded = await Promise.all(
    placed.map((entry) =>
      loadHGRPEffect(entry.effect).catch((error: unknown) => {
        console.error(`[hgrp] ${character.label}: effect ${entry.effect} failed to load`, error);
        return undefined;
      }),
    ),
  );
  return placed.flatMap((entry, index) => {
    const effect = loaded[index];
    if (!effect) return [];
    return [
      addEffectEntity(world, {
        label: `${character.label}/${entry.effect}`,
        socket: { host: host.id, node: entry.node, local: entry.local, follow: entry.follow },
        effect: {
          effect: effect.effect,
          resources: effect.resources,
          clock: { kind: 'free' },
        },
      }),
    ];
  });
}

function remove(world: World, ids: readonly string[]): void {
  for (const id of ids) {
    const entity = world.getEntityById(id);
    if (entity) world.removeEntity(entity);
  }
}

/**
 * CharUIModelMono.PlayWeaponChangeEffect: the previous change effects go, the display config's
 * weapon change effects play once.
 */
export async function playHGRPWeaponChangeEffects(
  world: World,
  character: HGRPStageCharacter,
): Promise<void> {
  const effects = byCharacter.get(character.assetId);
  if (!effects) return;
  remove(world, effects.changing);
  effects.changing = [];
  effects.changing = await spawn(world, character, effects.weaponChange);
}

/** LoadPotentialEffects / UnloadPotentialEffects: the max-potential effects on or off. */
export async function setHGRPPotentialEffects(
  world: World,
  character: HGRPStageCharacter,
  on: boolean,
): Promise<void> {
  const effects = byCharacter.get(character.assetId);
  if (!effects) return;
  remove(world, effects.potentialEntities);
  effects.potentialEntities = [];
  if (on) effects.potentialEntities = await spawn(world, character, effects.potential);
}

/** Every effect the character's display config can play: its weapon change and potential ones. */
export async function hgrpDisplayEffects(
  character: HGRPStageCharacter,
): Promise<LoadedVfxEffect[]> {
  const effects = byCharacter.get(character.assetId);
  if (!effects) return [];
  const loaded = await Promise.all(
    [...effects.weaponChange, ...effects.potential].map((entry) =>
      loadHGRPEffect(entry.effect).catch(() => undefined),
    ),
  );
  return loaded.filter((effect) => effect !== undefined);
}

/** Whether the character's display config has max-potential effects. */
export function hgrpHasPotentialEffects(character: HGRPStageCharacter): boolean {
  return (byCharacter.get(character.assetId)?.potential.length ?? 0) > 0;
}

/**
 * Per frame: a finished weapon change effect leaves the stage, and while the shader clock is
 * frozen the display effects stand at its time, so a picture of them is reproducible.
 */
export function updateHGRPDisplayEffects(world: World): void {
  const frozen = sceneSettings.shaderClock;
  for (const effects of byCharacter.values()) {
    effects.changing = effects.changing.filter((id) => {
      const fx = effectOf(world, id);
      if (fx && !fx.finished) return true;
      remove(world, [id]);
      return false;
    });
    for (const id of [...effects.changing, ...effects.potentialEntities]) {
      const fx = effectOf(world, id);
      if (!fx || fx.clock.kind !== 'free') continue;
      fx.clock.paused = frozen !== undefined;
      if (frozen !== undefined) fx.elapsed = frozen;
    }
  }
}

function effectOf(world: World, id: string): ParticleEffectComponent | undefined {
  const entity = world.getEntityById(id);
  return entity?.hasComponent(ParticleEffectComponent.componentName)
    ? entity.getComponent<ParticleEffectComponent>(ParticleEffectComponent.componentName)
    : undefined;
}

/**
 * The weapon appear / disappear entity render VFX registered on the character's weapon
 * entities (the weapon's own EntityRenderHelper in the client). Their clock is the weapon
 * display timeline's, which HGRPAttachmentSystem drives; call again for new weapon entities.
 */
export async function attachHGRPWeaponVfx(
  world: World,
  character: HGRPStageCharacter,
): Promise<void> {
  const config = byCharacter.get(character.assetId)?.config;
  const slot = character.weapon;
  if (!config || !slot) return;
  const names = [...config.weaponAppear.effects, ...config.weaponDisappear.effects];
  const loaded = await Promise.all(
    names.map((name) =>
      loadHGRPEntityEffect(name).catch((error: unknown) => {
        console.error(`[hgrp] ${character.label}: entity effect ${name} failed to load`, error);
        return undefined;
      }),
    ),
  );
  for (const entity of slot.entities) {
    let vfx = entityVfxOf(entity);
    if (!vfx) {
      vfx = world.createComponent(EntityRenderVfxComponent, {
        clock: { kind: 'free', paused: true },
      }) as EntityRenderVfxComponent;
      entity.addComponent(vfx);
    }
    for (const effect of loaded) if (effect) vfx.register(effect.asset);
  }
}

function entityVfxOf(entity: Entity): EntityRenderVfxComponent | undefined {
  return entity.hasComponent(EntityRenderVfxComponent.componentName)
    ? entity.getComponent<EntityRenderVfxComponent>(EntityRenderVfxComponent.componentName)
    : undefined;
}

/**
 * WeaponBundle's effect side of the weapon display state machine, on the timeline's clock:
 * every transition stops both effect lists, then plays the one it names. A restarted timeline
 * drops the calls it made before.
 */
export function playHGRPWeaponTransitions(
  character: HGRPStageCharacter,
  time: number,
  restarted: boolean,
  events: readonly WeaponDisplayEvent[],
): void {
  const config = byCharacter.get(character.assetId)?.config;
  const slot = character.weapon;
  if (!config || !slot) return;
  for (const entity of slot.entities) {
    const vfx = entityVfxOf(entity);
    if (!vfx) continue;
    if (restarted) vfx.clear();
    vfx.elapsed = time;
    for (const { at, transition } of events) {
      for (const name of config.weaponAppear.effects) vfx.stop(name, at);
      for (const name of config.weaponDisappear.effects) vfx.stop(name, at);
      const play =
        transition.play === 'appear'
          ? config.weaponAppear.effects
          : transition.play === 'disappear'
            ? config.weaponDisappear.effects
            : [];
      for (const name of play) vfx.play(name, at);
    }
  }
}
