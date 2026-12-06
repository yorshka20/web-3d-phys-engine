import { ParameterToggleComponent } from '@ecs/components/rendering/ParameterToggleComponent';
import type { World } from '@ecs/core/ecs/World';
import { createSocketedModel } from '@ecs/entities/socketedModel';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import type { HGRPCharacterFlags, HGRPPreset } from '@renderer/material/hgrp/descriptor';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import { type HGRPWeaponSource, hgrpWeaponAssetId } from '../assets/sources';
import type { HGRPContent } from '../content';
import type { HGRPWeaponRefined } from '../formats/weapons';
import type { HGRPCharacter } from './character';
import { attachHGRPWeaponVfx, playHGRPWeaponChangeEffects } from './displayEffects';
import { removeHGRPWeaponEffects, spawnHGRPWeaponEffects } from './weaponEffects';

// The formation / team screen's idle clips (`A_actor_<actor>_uiteam_idle_*`)
const TEAM_CLIP = /_uiteam_/;
// The client's combat clips (`A_actor_<actor>_battle_*`), or the team screen's
const BATTLE_OR_TEAM_CLIP = /_battle_|_uiteam_/;

/** The weapons a character's slot accepts, rarest first. */
export function hgrpWeaponsFor(content: HGRPContent, character: HGRPCharacter): HGRPWeaponSource[] {
  const type = character.weapon?.type;
  return type
    ? content.weapons
        .filter((weapon) => weapon.type === type)
        .sort((a, b) => b.rarity - a.rarity || a.name.en.localeCompare(b.name.en))
    : [];
}

// A weapon's model is loaded once per variant and shared by every character that mounts it.
// The refined variant is the same glb with its edits applied, registered as an asset of its own.
async function loadHGRPWeapon(
  weapon: HGRPWeaponSource,
  refined: boolean,
  flags: HGRPCharacterFlags,
): Promise<void> {
  const assetId = hgrpWeaponAssetId(weapon, refined);
  if (assetRegistry.getAssetDescriptor(assetId)) return;
  const preset = (await (await fetch(weapon.presetUrl)).json()) as HGRPPreset;
  const variant =
    refined && weapon.refinedUrl
      ? ((await (await fetch(weapon.refinedUrl)).json()) as HGRPWeaponRefined)
      : undefined;
  await AssetLoader.loadHGRPCharacter({
    url: weapon.modelUrl,
    assetId,
    preset: variant
      ? { ...preset, materials: { ...preset.materials, ...variant.preset.materials } }
      : preset,
    textureUrls: weapon.textureUrls,
    flags,
    edits: variant,
  });
}

/**
 * Mounts `weaponId` (a library weapon of the slot's type) in every socket of the character's
 * weapon slot, replacing what was there, in the slot's variant. Each socket gets an entity of
 * its own, carried by the character's posed socket node (SocketComponent);
 * ParameterToggleSystem shows and hides them.
 */
export async function equipHGRPWeapon(
  world: World,
  content: HGRPContent,
  character: HGRPCharacter,
  weaponId: string,
  flags: HGRPCharacterFlags,
): Promise<void> {
  const slot = character.weapon;
  const host = character.entity;
  const weapon = content.weapons.find((candidate) => candidate.id === weaponId);
  if (!slot || !host) throw new Error(`[hgrp] ${character.label} has no weapon slot`);
  if (!weapon || weapon.type !== slot.type) {
    throw new Error(`[hgrp] ${weaponId} is not a ${slot.type} of the weapon library`);
  }
  const refined = slot.refined && weapon.refinedUrl !== undefined;
  await loadHGRPWeapon(weapon, refined, flags);
  const assetId = hgrpWeaponAssetId(weapon, refined);
  const model = assetRegistry.getAssetDescriptor<'gltf'>(assetId)?.rawData as GLTFModel | undefined;
  const previous = slot.id;
  removeHGRPWeaponEffects(world, slot);
  for (const entity of slot.entities) world.removeEntity(entity);
  slot.entities = slot.sockets.map((socket) => {
    // Drawn with the character, and with the prop whose prefab holds its socket; a skinned
    // weapon (the funnels) is posed from its own skeleton, in its bind pose
    const entity = createSocketedModel(world, {
      label: `${character.label}/${weapon.id}`,
      assetId,
      host: host.id,
      node: socket.node,
      local: socket.local,
      visibilityPart: socket.host,
      skinned: model?.nodes !== undefined,
    });
    // The weapon follows the client's state machine over the clip's WeaponHide
    // (parameterToggle.ts): shown once the parameter falls to 0.01, and still drawn for the
    // display config's disappear duration after it rises, while its disappear effect plays
    // (attachHGRPWeaponVfx sets those). Its Character Info clips (`ui_*`, 813 of 863) all carry
    // WeaponHide. A clip that does not drive it is the viewer's to decide: in a world clip the
    // display config's showWhenFight puts it in the combat clips, and the relax and interaction
    // clips play with empty hands (laevat's ice cream is eaten without the sword) — inferred
    // from the clip set. The team screen shows the weapon (the display config's showWhenIdle)
    // whatever WeaponHide its clips carry: every character's `uiteam_idle_*` holds WeaponHide at
    // 1 throughout, a curve the Character Info clips share, while the hands grip as on the
    // weapon page and the user confirmed laevat holds her sword there. Inferred, not read from
    // client code: those clips count as not driving it.
    entity.addComponent(
      world.createComponent(ParameterToggleComponent, {
        driver: host.id,
        parameter: slot.hideHash,
        shownAtMost: 0.01,
        ignoredIn: TEAM_CLIP,
        shownUndrivenIn: BATTLE_OR_TEAM_CLIP,
        enabled: character.weaponVisible,
      }),
    );
    // Shown by ParameterToggleSystem once the host has a pose to place it on
    return entity;
  });
  slot.id = weapon.id;
  await attachHGRPWeaponVfx(world, content, character);
  await spawnHGRPWeaponEffects(world, content, character, weapon, refined);
  // A weapon put in the hands in place of another (the client's Lua calls this on the weapon
  // page); the first weapon a character loads with is no change
  if (previous !== undefined && previous !== weapon.id) {
    await playHGRPWeaponChangeEffects(world, content, character);
  }
}

/** Shows or hides the character's weapon as far as the user is concerned. */
export function setHGRPWeaponVisible(character: HGRPCharacter, visible: boolean): void {
  character.weaponVisible = visible;
  for (const entity of character.weapon?.entities ?? []) {
    const toggle = entity.tryGetComponent(ParameterToggleComponent);
    if (toggle) toggle.enabled = visible;
  }
}
