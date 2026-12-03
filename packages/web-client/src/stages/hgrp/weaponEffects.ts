import { ParticleEffectComponent } from '@ecs/components/rendering/ParticleEffectComponent';
import { ParticleRenderComponent } from '@ecs/components/rendering/ParticleRenderComponent';
import { World } from '@ecs/core/ecs/World';
import { addEffectEntity } from '@ecs/systems/animation/effectEntity';
import { mat4 } from 'gl-matrix';
import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';

import type { HGRPStageCharacter, HGRPStageWeaponSlot, HGRPWeaponSource } from './characters';
import { loadHGRPEffect } from './vfx';

// The effects a weapon model carries in its own prefab (the ink of Endministrator's skin sword)
// and the ones its max-refinement variant adds (a claymore's glow, a sword's lightning): looping
// effects of the library, each fixed in the weapon model's space, drawn while the weapon is.
// They hang on the socket the weapon itself hangs on, at the weapon's frame times their own, so
// they need no node graph of the weapon (a rigid weapon's is flattened away). They have no
// trigger in the client — they are part of the weapon — so they run on a free clock from the
// moment the weapon is mounted, which the automation's frozen shader clock holds.

// _weapons/<model>/effects.json, as scripts/hgrp/vfx-weapons.mjs writes it
interface HGRPWeaponEffectPlacement {
  // The library effect
  effect: string;
  // The effect's root in the prefab
  node: string;
  // The root's frame in the weapon model's space, column-major (its scale stays in the effect)
  local: number[];
}

interface HGRPWeaponEffectsFile {
  schemaVersion: 1;
  model: string;
  base: HGRPWeaponEffectPlacement[];
  // The refined variant's: the base ones it keeps and the ones it adds
  refined: HGRPWeaponEffectPlacement[];
}

const files = new Map<string, Promise<HGRPWeaponEffectsFile>>();

function effectsFile(url: string): Promise<HGRPWeaponEffectsFile> {
  let file = files.get(url);
  if (!file) {
    file = fetch(url).then((response) => response.json() as Promise<HGRPWeaponEffectsFile>);
    file.catch(() => files.delete(url));
    files.set(url, file);
  }
  return file;
}

/** The slot's weapon effects leave the stage. */
export function removeHGRPWeaponEffects(world: World, slot: HGRPStageWeaponSlot): void {
  for (const id of slot.effects.flat()) {
    const entity = world.getEntityById(id);
    if (entity) world.removeEntity(entity);
  }
  slot.effects = [];
}

/**
 * The effects `weapon` carries, in the variant mounted, put on each socket of the character's
 * weapon slot. Call after the slot's weapon entities are made.
 */
export async function spawnHGRPWeaponEffects(
  world: World,
  character: HGRPStageCharacter,
  weapon: HGRPWeaponSource,
  refined: boolean,
): Promise<void> {
  const slot = character.weapon;
  const host = character.entity;
  if (!slot || !host || !weapon.effectsUrl) return;
  const entities = slot.entities;
  const file = await effectsFile(weapon.effectsUrl);
  const placements = refined ? file.refined : file.base;
  const loaded = await Promise.all(
    placements.map((placement) =>
      loadHGRPEffect(placement.effect).catch((error: unknown) => {
        console.error(`[hgrp] ${weapon.id}: effect ${placement.effect} failed to load`, error);
        return undefined;
      }),
    ),
  );
  // The weapon was swapped while the effects loaded: the newer mount spawns its own
  if (slot.entities !== entities) return;
  slot.effects = slot.sockets.map((socket, index) =>
    placements.flatMap((placement, at) => {
      const effect = loaded[at];
      if (!effect) return [];
      const local = new Float32Array(16);
      mat4.multiply(local, socket.local, placement.local as unknown as mat4);
      return [
        addEffectEntity(world, {
          label: `${entities[index].getLabel()}/${placement.effect}`,
          socket: { host: host.id, node: socket.node, local },
          effect: { effect: effect.effect, resources: effect.resources, clock: { kind: 'free' } },
        }),
      ];
    }),
  );
}

/**
 * Per frame, after the weapon entities' visibility is decided: each socket's effects are drawn
 * with its weapon, and stand at the frozen shader clock's time while there is one.
 */
export function updateHGRPWeaponEffects(
  world: World,
  slot: HGRPStageWeaponSlot,
  visible: readonly boolean[],
): void {
  const frozen = sceneSettings.shaderClock;
  slot.effects.forEach((ids, socket) => {
    for (const id of ids) {
      const entity = world.getEntityById(id);
      if (!entity) continue;
      const render = entity.getComponent<ParticleRenderComponent>(
        ParticleRenderComponent.componentName,
      );
      if (render) render.visible = visible[socket] ?? false;
      const fx = entity.getComponent<ParticleEffectComponent>(
        ParticleEffectComponent.componentName,
      );
      if (!fx || fx.clock.kind !== 'free') continue;
      fx.clock.paused = frozen !== undefined;
      if (frozen !== undefined) fx.elapsed = frozen;
    }
  });
}
