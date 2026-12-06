import { createSocketedModel } from '@ecs/entities/socketedModel';
import { preloadEntities } from '@ecs/systems/rendering/preload';
import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { Mesh3DComponent } from '@ecs/components/physics/mesh/Mesh3DComponent';
import { FacialComponent } from '@ecs/components/rendering/FacialComponent';
import { AnimCurvesComponent } from '@ecs/components/rendering/AnimCurvesComponent';
import { AnimEventsComponent } from '@ecs/components/rendering/AnimEventsComponent';
import { WeatherExposureComponent } from '@ecs/components/environment/WeatherExposureComponent';
import { ParameterToggleComponent } from '@ecs/components/rendering/ParameterToggleComponent';
import { ParameterVisibilityComponent } from '@ecs/components/rendering/ParameterVisibilityComponent';
import { AnimGraphComponent } from '@ecs/components/rendering/AnimGraphComponent';
import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import { ModelBoundsComponent } from '@ecs/components/rendering/ModelBoundsComponent';
import { entityWorldScale, jointWorldPosition, type WorldSphere } from '@ecs/utils/worldBounds';
import { type ModelBounds, modelBounds } from '@renderer/assets/modelBounds';
import { WebGPU3DRenderComponent } from '@ecs/components/rendering/render/WebGPU3DRenderComponent';
import { Entity } from '@ecs/core/ecs/Entity';
import { World } from '@ecs/core/ecs/World';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import { AssetLoadProgress } from '@renderer/webGPU/core/AssetLoader';
import { GLTFModel } from '@renderer/assets/GltfModel';
import { attachFacialRig } from '@animation/facial/facial';
import { attachHumanoidRig } from '@animation/humanoid/binding';
import { nodePaths } from '@animation/rig';
import { HGRPCharacterFlags, HGRPPreset } from '@renderer/material/hgrp/descriptor';
import { setHGRPGateEnabled } from '@renderer/material/hgrp/shadingState';
import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';
import { quat, vec3 } from 'gl-matrix';

import { retainCachedAssets } from '../../app/assetCache';
import { type HGRPAssetSet, openHGRPAssetSet } from '@hgrp/assets/assetSet';
import {
  type HGRPCharacterSource,
  type HGRPClipSource,
  type HGRPWeaponSource,
  hgrpWeaponAssetId,
  readHGRPCharacterSources,
} from '@hgrp/assets/sources';
import type { HGRPAttachmentLayout } from '@hgrp/formats/attachments';
import type { HGRPWeaponRefined } from '@hgrp/formats/weapons';
import { type HGRPContent, openHGRPContent } from '@hgrp/content';
import { type HGRPCharacterIdentity, loadHGRPRoster } from '@hgrp/assets/roster';
import { loadHGRPLightRig } from './lightRig';
import { hgrpPageRequest } from './sceneRequest';
import {
  attachHGRPDisplayEffects,
  type HGRPCharacterDisplayEffects,
  attachHGRPWeaponVfx,
  hgrpDisplayEffects,
  playHGRPWeaponChangeEffects,
  setHGRPPotentialEffects,
} from './displayEffects';
import { removeHGRPWeaponEffects, spawnHGRPWeaponEffects } from './weaponEffects';
import {
  attachHGRPAnimator,
  hgrpEntranceClips,
  loadHGRPPropClips,
  playHGRPAnimatorEntrance,
  playHGRPClip,
  setHGRPPlaying,
  stopHGRPPlayback,
} from './animatorStates';
import { attachHGRPVfx, prepareHGRPClipVfx } from './vfx';
import { setHGRPWeatherSource } from './weather';
import { gameText, type Text, untranslated } from '../../ui/i18n/text';

// The HGRP stage roster: which characters exist, which of them are on stage, and where they
// stand. A character's assets are only fetched when it is first switched on, because one
// character costs 200-350 MB of decoded texture data that is held for the session — loading
// the whole roster up front exhausts the tab long before the picture is interesting.
//
// Layout runs in LAYOUT space — metres at the assets' own scale, ground at y = 0 — and turns
// each character's row slot plus the user's adjustments into the entity's transform:
//
//   world scale     = globalScale x character scale
//   anchor          = the model-space point set on the slot's ground point (bounds centre x/z,
//                     lowest y — the feet), so the model stands on the ground whatever its
//                     rip offset (Pelica's bind pose sits at x/z ≈ [-2.07, 4.97], Laevatian's is
//                     origin-centred)
//   slot ground pt  = globalScale x (slot + offset), lifted to the stage ground
//   position        = slot ground point - R(rotation) * (world scale * anchor)
//
// Subtracting the ROTATED, SCALED anchor keeps the feet on the slot point when the character
// is rotated or resized: the transform rotates about the model origin, which is not where
// the feet are. Global scale scales the layout too (slots spread apart with the characters)
// so the group keeps its arrangement; the ground plane (main.ts) does not move.
//
// The shaders read the draw's world scale off the model matrix (core/hgrp_transform.wgsl), so
// no shading constant needs retuning when these change.

// One prop the character always carries (the client's CharacterDisplayConfig decoItemData /
// staticWeaponData), grafted into the character's glb by the converter
export interface HGRPStageMount {
  name: string;
  kind: HGRPAttachmentLayout['mounts'][number]['kind'];
  // Node path of its prefab root below the scene root
  path: string;
  hideCurve: string | null;
  hideHash: number | null;
  // Mesh instances of the mount itself (a mount nested in it owns its own), as
  // WebGPU3DRenderComponent addresses them
  instances: readonly number[];
  // Index of the mount this one is mounted in (lizhiyan's funnels sit in her decos), in
  // HGRPStageCharacter.mounts; a hidden host hides what it carries
  host?: number;
}

// Whether a humanoid clip moves this character's body: it needs the Avatar and its binding
export function hasHGRPAvatar(character: HGRPStageCharacter): boolean {
  return Boolean(character.source.avatarUrl && character.source.avatarBindingUrl);
}

// The character's weapon slot: its sockets, filled with one weapon of the slot's type
export interface HGRPStageWeaponSlot {
  type: string;
  defaultId: string;
  signatureId: string | undefined;
  hideCurve: string;
  hideHash: number;
  sockets: readonly {
    // The carrying node, as an index into the character model's nodes
    node: number;
    local: Float32Array;
    // The mount whose prefab holds the socket (typhoea's bow), in HGRPStageCharacter.mounts
    host?: number;
  }[];
  // The weapon mounted now, and the entities that draw it, one per socket
  id: string | undefined;
  // Whether the weapon shows its max-refinement variant, where it has one
  refined: boolean;
  entities: Entity[];
  // The effect entities the weapon carries, per socket (weaponEffects.ts)
  effects: string[][];
}

// The weapons a character's slot accepts, rarest first
export function hgrpWeaponsFor(character: HGRPStageCharacter): HGRPWeaponSource[] {
  const type = character.weapon?.type;
  return type
    ? hgrpContent()
        .weapons.filter((weapon) => weapon.type === type)
        .sort((a, b) => b.rarity - a.rarity || a.name.en.localeCompare(b.name.en))
    : [];
}

/** What the UI calls a character: the game's name where the data has one, else its folder. */
export function hgrpCharacterName(character: HGRPStageCharacter): Text {
  return character.identity ? gameText(character.identity.name) : untranslated(character.label);
}

export interface HGRPStageCharacter {
  assetId: string;
  // The character folder (`laevat`): the id URLs, logs and the asset set use
  label: string;
  // What the game calls it and its head card (roster.ts); undefined for a folder the data does
  // not name
  identity: HGRPCharacterIdentity | undefined;
  source: HGRPCharacterSource;
  // Undefined until the character is first switched on (assets fetched, entity created)
  entity: Entity | undefined;
  visible: boolean;
  // Model-space point placed on the slot's ground point; known once the model is loaded
  anchor: readonly [number, number, number];
  // Footprint along X, what the row layout spaces the characters by
  width: number;
  // Layout-space ground point of the slot (y is always 0), assigned by the row layout
  slot: readonly [number, number, number];
  // Calibration-panel adjustments, in layout metres / degrees / a multiplier on globalScale
  offset: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number };
  scale: number;
  // Whether the weapon mounts are drawn, as far as the user is concerned: a clip's WeaponHide
  // parameter hides them on top of this (ParameterToggleComponent), the way the game does per clip; the
  // photo mode's own rule has no counterpart here.
  weaponVisible: boolean;
  // Max potential unlocked: the CharacterNPR_VFX layer and the potential effects
  // (CharUIModelMono.LoadPotentialEffects) are on
  maxPotential: boolean;
  // The props mounted on the character; known once the model is loaded
  mounts: readonly HGRPStageMount[];
  // Known once the model is loaded; absent for a character without a weapon
  weapon: HGRPStageWeaponSlot | undefined;
  // The display config's effects (displayEffects.ts); known once the model is loaded
  displayEffects: HGRPCharacterDisplayEffects | undefined;
  // The entities the world weapons stand as (worldWeapons.ts), while the skills are attached
  worldWeapons: Entity[];
}

export const hgrpStage = {
  // Uniform scale of the whole layout; 1 = the assets' metre scale. Larger values make the
  // characters fill the camera's orbit range, which is what the detail-inspection sessions
  // need. `?scale=` seeds it, the Stage tab edits it live.
  globalScale: 4,
  // Ground plane height (main.ts createPlane); the characters' feet sit here.
  groundY: -1,
  characters: [] as HGRPStageCharacter[],
  // The published asset set the roster was read from, and what its characters share
  content: undefined as HGRPContent | undefined,
};

export function hgrpContent(): HGRPContent {
  if (!hgrpStage.content) throw new Error('[hgrp] the asset set is not open yet');
  return hgrpStage.content;
}

// Clear space between two models' bind-pose bounding boxes, in layout metres.
const CHARACTER_GAP = 0.5;

// The characters the HGRP shading was calibrated against lead the roster. The stage opens
// empty: every character, these included, is switched on from the roster.
const LEADING_CHARACTER_FOLDERS = ['pelica', 'laevat', 'ardelia'];

// Every character in the asset manifest is a roster entry, so a newly converted character
// (scripts/hgrp/convert.mjs) appears in the Stage tab without a code change. Only URLs are
// listed — the preset JSON is fetched at load time, so an unswitched character costs nothing
// but its row in the list.
async function openStageAssets(): Promise<HGRPAssetSet> {
  const assets = await openHGRPAssetSet(
    new URL(import.meta.env.VITE_HGRP_MANIFEST, window.location.href).href,
  );
  void retainCachedAssets(assets.urls());
  return assets;
}

function readRoster(assets: HGRPAssetSet): HGRPStageCharacter[] {
  const roster: { folder: string; character: HGRPStageCharacter }[] = [];
  for (const { folder, source } of readHGRPCharacterSources(assets)) {
    roster.push({
      folder,
      character: {
        assetId: `hgrp_${folder}`,
        label: folder,
        identity: undefined,
        source,
        entity: undefined,
        visible: false,
        anchor: [0, 0, 0],
        width: 0,
        slot: [0, 0, 0],
        offset: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: 1,
        weaponVisible: true,
        maxPotential: characterFlags().maxPotential ?? false,
        mounts: [],
        weapon: undefined,
        displayEffects: undefined,
        worldWeapons: [],
      },
    });
  }
  // The leading characters come first, in the order they are declared, so switching them on
  // gives the arrangement the calibration screenshots were taken in; the rest follow in
  // manifest order (alphabetical).
  const rank = (folder: string) => {
    const index = LEADING_CHARACTER_FOLDERS.indexOf(folder);
    return index < 0 ? LEADING_CHARACTER_FOLDERS.length : index;
  };
  return roster.sort((a, b) => rank(a.folder) - rank(b.folder)).map((entry) => entry.character);
}

/**
 * Sets the layout's uniform scale. It is the world's units per metre, which the renderer's
 * effect shaders measure the game's metre lengths in, so the two change together.
 */
export function setHGRPStageScale(scale: number): void {
  hgrpStage.globalScale = scale;
  sceneSettings.worldUnitsPerMetre = scale;
}

export async function resetHGRPStage(): Promise<void> {
  setHGRPStageScale(hgrpScaleFromUrl());
  const assets = await openStageAssets();
  hgrpStage.content = await openHGRPContent(assets);
  hgrpStage.characters = readRoster(assets);
  const identities = await loadHGRPRoster(assets);
  for (const character of hgrpStage.characters) {
    character.identity = identities.get(character.label);
  }
  setHGRPWeatherSource(assets);
}

export function hgrpScaleFromUrl(): number {
  const scale = hgrpPageRequest().scale;
  return scale !== undefined && scale > 0 ? scale : hgrpStage.globalScale;
}

// `?refined=1` mounts every weapon in its max-refinement variant, like `?maxpotential=1`; the
// character panel switches it per character.
function refinedFromUrl(): boolean {
  return hgrpPageRequest().refined ?? false;
}

// Optional material layers are per character, so the switch travels with the load call.
// `?maxpotential=1` turns on every character's CharacterNPR_VFX layer for look comparison,
// the same way `?clip=` picks an animation.
function characterFlags(): HGRPCharacterFlags {
  return {
    maxPotential: hgrpPageRequest().maxPotential ?? false,
  };
}

// The panels rebuild their per-character sections from this, since a character can join the
// stage at any time.
const listeners = new Set<() => void>();

export function onHGRPStageChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emitStageChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

// The export's head joint; the face materials already shade in its frame
const HEAD_JOINT = 'Bip001_Head';

/**
 * A world-space sphere around the character's head, posed as it is this frame: the head
 * joint's position, with a radius taken as a share of the character's height. Undefined until
 * the first animation tick has composed the pose.
 */
export function hgrpCharacterHeadSphere(character: HGRPStageCharacter): WorldSphere | undefined {
  const entity = character.entity;
  const bounds = entity?.tryGetComponent(ModelBoundsComponent);
  const scale = entity && entityWorldScale(entity);
  const model = assetRegistry.getAssetDescriptor<'gltf'>(character.assetId)?.rawData as
    | GLTFModel
    | undefined;
  const node = model?.nodes?.findIndex((candidate) => candidate.name === HEAD_JOINT) ?? -1;
  const center = entity && jointWorldPosition(entity, node);
  if (!bounds || !scale || !center) return undefined;
  return { center, radius: (bounds.max[1] - bounds.min[1]) * 0.09 * scale };
}

function createCharacterEntity(
  world: World,
  character: HGRPStageCharacter,
  bounds: ModelBounds,
): Entity {
  const entity = world.createEntity('object');
  entity.setLabel(character.label);

  entity.addComponent(
    world.createComponent(Mesh3DComponent, {
      descriptor: { type: 'gltf', primitiveType: 'triangle-list', assetId: character.assetId },
    }),
  );

  entity.addComponent(world.createComponent(ModelBoundsComponent, { bounds }));

  // Placed by the row layout once the entity carries its transform; the anchor is the
  // model's feet, the slot its ground point in the row.
  entity.addComponent(
    world.createComponent(Transform3DComponent, {
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    }),
  );

  // The rig is posed every render tick by SkeletalAnimationSystem. It holds its bind pose
  // until the character comes on stage (playHGRPEntrance); a character without stage clips
  // of its own keeps it — the pool still offers it every other character's clip, but only
  // when the user asks for one.
  entity.addComponent(world.createComponent(SkeletonComponent, {}));
  entity.addComponent(world.createComponent(AnimGraphComponent, {}));
  // Its clips' Animator parameters (WeaponHide, the decos' hide curves), which show and hide its props
  entity.addComponent(world.createComponent(AnimCurvesComponent, {}));
  // Its clips' AnimationEvents as the playhead passes them; SetWetIntensity soaks it
  entity.addComponent(world.createComponent(AnimEventsComponent, {}));
  // The weather reaches it: rain, and the soak its clips' events call for
  entity.addComponent(world.createComponent(WeatherExposureComponent, {}));
  // The client's rule for a mounted item (CharUIModelMono._UpdateDecoItemVisibilityByCurveValue,
  // per the export's README): it shows while its Animator parameter is below 0.1, where a clip
  // that does not drive it leaves it at the controller's default, 0. The client loads the decos
  // and the static weapon only in Character Info, so they show only while the clip plays as a
  // state of the character's own Animator. A hidden mount hides what it carries.
  entity.addComponent(
    world.createComponent(ParameterVisibilityComponent, {
      bindings: character.mounts.map((mount) => ({
        instances: mount.instances,
        parameter: mount.hideHash,
        host: mount.host,
      })),
      hiddenFrom: 0.1,
      animatorStatesOnly: true,
    }),
  );
  // The face layer (FacialSystem) runs only where the model carries a face rig
  entity.addComponent(world.createComponent(FacialComponent, {}));

  // No material: an HGRP primitive is drawn from the material joined onto it at load time.
  // Hidden until the load has everything it draws with ready (setHGRPCharacterVisible): shown
  // earlier, it would stand in its bind pose while its clips load and then stall the frames
  // that compile its pipelines.
  entity.addComponent(world.createComponent(WebGPU3DRenderComponent, { visible: false }));

  world.addEntity(entity);
  return entity;
}

// The mounts of attachments.json resolved onto the loaded model: a mount owns the mesh
// instances below its root down to the root of any mount nested in it.
function resolveMounts(
  model: GLTFModel,
  layout: HGRPAttachmentLayout | undefined,
): HGRPStageMount[] {
  if (!layout || !model.nodes || !model.roots) return [];
  const nodes = model.nodes;
  const paths = nodePaths(nodes, model.roots);
  const placed = layout.mounts.flatMap((mount) => {
    const root = paths.get(mount.path);
    if (root === undefined) {
      console.warn(`[hgrp] mount ${mount.name}: no node ${mount.path} in the model`);
      return [];
    }
    return [{ mount, root }];
  });
  const mountOfRoot = new Map(placed.map(({ root }, index) => [root, index]));
  const owner = new Map<number, number>();
  const hosts: (number | undefined)[] = placed.map(() => undefined);
  placed.forEach(({ root }, index) => {
    const stack = [...nodes[root].children];
    owner.set(root, index);
    while (stack.length > 0) {
      const node = stack.pop()!;
      const nested = mountOfRoot.get(node);
      if (nested !== undefined) {
        hosts[nested] = index;
        continue;
      }
      owner.set(node, index);
      stack.push(...nodes[node].children);
    }
  });
  return placed.map(({ mount }, index) => ({
    name: mount.name,
    kind: mount.kind,
    path: mount.path,
    hideCurve: mount.hideCurve,
    hideHash: mount.hideHash,
    instances: model.instances.flatMap((instance, i) =>
      owner.get(instance.node) === index ? [i] : [],
    ),
    host: hosts[index],
  }));
}

// The weapon slot of attachments.json resolved onto the loaded model; a socket inside a grafted
// prop (typhoea's bow) is carried by that prop
function resolveWeaponSlot(
  model: GLTFModel,
  layout: HGRPAttachmentLayout | undefined,
  mounts: readonly HGRPStageMount[],
): HGRPStageWeaponSlot | undefined {
  const weapon = layout?.weapon;
  if (!weapon || !model.nodes || !model.roots) return undefined;
  const paths = nodePaths(model.nodes, model.roots);
  const sockets = weapon.sockets.flatMap(({ path, socket }) => {
    const node = paths.get(path);
    if (node === undefined) {
      console.warn(`[hgrp] weapon socket ${path}: not in the model`);
      return [];
    }
    // The innermost mount containing the socket
    let host: number | undefined;
    mounts.forEach((mount, index) => {
      if (
        path.startsWith(`${mount.path}/`) &&
        (host === undefined || mount.path.length > mounts[host].path.length)
      ) {
        host = index;
      }
    });
    return [{ node, local: Float32Array.from(socket), host }];
  });
  return {
    type: weapon.type,
    defaultId: weapon.default,
    signatureId: weapon.signature ?? undefined,
    hideCurve: weapon.hideCurve,
    hideHash: weapon.hideHash,
    sockets,
    id: undefined,
    refined: refinedFromUrl(),
    entities: [],
    effects: [],
  };
}

export function setHGRPWeaponVisible(character: HGRPStageCharacter, visible: boolean): void {
  character.weaponVisible = visible;
  for (const entity of character.weapon?.entities ?? []) {
    const toggle = entity.tryGetComponent(ParameterToggleComponent);
    if (toggle) toggle.enabled = visible;
  }
}

// The client's clip naming: `A_actor_<actor>_battle_*` are combat clips
const BATTLE_CLIP = /_battle_/;
// The formation / team screen's idle clips (`A_actor_<actor>_uiteam_idle_*`)
const TEAM_CLIP = /_uiteam_/;
// Either of them
const BATTLE_OR_TEAM_CLIP = /_battle_|_uiteam_/;

/**
 * Unlocks or locks the character's max potential: its CharacterNPR_VFX layer
 * (HGRPCharacterFlags.maxPotential) and its potential effects.
 */
export async function setHGRPMaxPotential(
  world: World,
  character: HGRPStageCharacter,
  on: boolean,
): Promise<void> {
  character.maxPotential = on;
  const model = assetRegistry.getAssetDescriptor<'gltf'>(character.assetId)?.rawData as
    | GLTFModel
    | undefined;
  if (model) setHGRPGateEnabled(model, 'maxPotential', on);
  await setHGRPPotentialEffects(world, character, on);
  emitStageChange();
}

// A weapon's model is loaded once per variant and shared by every character that mounts it.
// The refined variant is the same glb with its edits applied, registered as an asset of its own.
async function loadHGRPWeapon(weapon: HGRPWeaponSource, refined: boolean): Promise<void> {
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
    flags: characterFlags(),
    edits: variant,
  });
}

/**
 * Mount `weaponId` (a library weapon of the slot's type) in every socket of the character's
 * weapon slot, replacing what was there. Each socket gets an entity of its own, carried by the
 * character's posed socket node (SocketComponent); ParameterToggleSystem shows and hides them.
 */
export async function setHGRPWeapon(
  world: World,
  character: HGRPStageCharacter,
  weaponId: string,
): Promise<void> {
  const slot = character.weapon;
  const host = character.entity;
  const weapon = hgrpContent().weapons.find((candidate) => candidate.id === weaponId);
  if (!slot || !host) throw new Error(`[hgrp] ${character.label} has no weapon slot`);
  if (!weapon || weapon.type !== slot.type) {
    throw new Error(`[hgrp] ${weaponId} is not a ${slot.type} of the weapon library`);
  }
  const refined = slot.refined && weapon.refinedUrl !== undefined;
  await loadHGRPWeapon(weapon, refined);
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
  await attachHGRPWeaponVfx(world, character);
  await spawnHGRPWeaponEffects(world, character, weapon, refined);
  // A weapon put in the hands in place of another (the client's Lua calls this on the weapon
  // page); the first weapon a character loads with is no change
  if (previous !== undefined && previous !== weapon.id) {
    await playHGRPWeaponChangeEffects(world, character);
  }
  emitStageChange();
}

/** Show the mounted weapon in its max-refinement variant, or back in its base one. */
export async function setHGRPWeaponRefined(
  world: World,
  character: HGRPStageCharacter,
  refined: boolean,
): Promise<void> {
  const slot = character.weapon;
  if (!slot) throw new Error(`[hgrp] ${character.label} has no weapon slot`);
  slot.refined = refined;
  if (slot.id) await setHGRPWeapon(world, character, slot.id);
  else emitStageChange();
}

// Concurrent switch-ons of the same character (a double click, or the stage's own default
// load racing the panel) must share one load, or the second run registers the asset twice.
const loading = new Map<string, Promise<void>>();

// 'setup': the model is registered; the first clip, the Avatar and the light rig are joining
export interface HGRPLoadProgress extends Omit<AssetLoadProgress, 'phase'> {
  phase: AssetLoadProgress['phase'] | 'setup';
}

// Progress changes per received chunk, so it has its own channel: a stage-change listener
// rebuilds whole panels and must not run at download rate
const loadProgress = new Map<string, HGRPLoadProgress>();
const progressListeners = new Set<() => void>();

function setLoadProgress(assetId: string, progress: HGRPLoadProgress | undefined): void {
  if (progress) loadProgress.set(assetId, progress);
  else loadProgress.delete(assetId);
  for (const listener of progressListeners) listener();
}

export function hgrpLoadProgress(assetId: string): HGRPLoadProgress | undefined {
  return loadProgress.get(assetId);
}

export function onHGRPLoadProgress(listener: () => void): () => void {
  progressListeners.add(listener);
  return () => {
    progressListeners.delete(listener);
  };
}

/**
 * A clip of the character's pool by request: a number is the n-th own clip, a name is matched
 * against the pool names and then the bare clip names, own clips first — so another
 * character's clip can be asked for by the name it has in its own folder.
 */
export function hgrpClipFor(
  character: HGRPStageCharacter,
  clip: number | string,
): HGRPClipSource | undefined {
  const { clips } = character.source;
  if (typeof clip === 'number') return clips.filter((entry) => entry.own)[clip];
  return (
    clips.find((entry) => entry.name === clip) ??
    clips.find((entry) => entry.name.slice(entry.name.lastIndexOf('/') + 1) === clip)
  );
}

// The clip a character takes the stage with when one is requested (`?clip=`): it loops, for
// look comparison against in-game footage, instead of the Character Info entrance
function requestedClipOf(character: HGRPStageCharacter): HGRPClipSource | undefined {
  const { clip } = hgrpPageRequest();
  return clip === undefined ? undefined : hgrpClipFor(character, clip);
}

// Every time a character comes on stage it plays its Character Info entrance, which runs on into
// the overview idle through the Animator's exit-time transitions; a requested clip loops instead,
// and a character without either holds its bind pose
function playHGRPEntrance(character: HGRPStageCharacter): void {
  const requested = requestedClipOf(character);
  if (requested) {
    playHGRPClip(character, requested.name, { loop: true });
    setHGRPPlaying(character, true);
  } else if (!playHGRPAnimatorEntrance(character)) {
    stopHGRPPlayback(character);
  }
}

export function loadHGRPCharacter(world: World, character: HGRPStageCharacter): Promise<void> {
  const inFlight = loading.get(character.assetId);
  if (inFlight) {
    return inFlight;
  }
  const { assetId } = character;
  const load = (async () => {
    setLoadProgress(assetId, { phase: 'download', loaded: 0, total: 0, files: 0, filesDone: 0 });
    const preset = (await (await fetch(character.source.presetUrl)).json()) as HGRPPreset;
    await AssetLoader.loadHGRPCharacter({
      url: character.source.modelUrl,
      assetId: character.assetId,
      preset,
      textureUrls: character.source.textureUrls,
      flags: characterFlags(),
      onProgress: (progress) => setLoadProgress(assetId, progress),
    });
    const downloaded = loadProgress.get(assetId);
    if (downloaded) setLoadProgress(assetId, { ...downloaded, phase: 'setup' });

    const model = assetRegistry.getAssetDescriptor<'gltf'>(character.assetId)?.rawData as
      | GLTFModel
      | undefined;
    if (!model) {
      throw new Error(`[hgrp] ${character.assetId} loaded but is not in the asset registry`);
    }
    const own = character.source.clips.filter((clip) => clip.own);
    // The Avatar binds before any clip is attached: a humanoid clip's body is solved against
    // it at play time, on this character or any other with an Avatar (Unity's retargeting).
    const { avatarUrl, avatarBindingUrl } = character.source;
    if (avatarUrl && avatarBindingUrl) {
      const [avatar, binding] = await Promise.all([
        fetch(avatarUrl).then((response) => response.json()),
        fetch(avatarBindingUrl).then((response) => response.json()),
      ]);
      attachHumanoidRig(model, avatar, binding);
    } else if (avatarUrl || avatarBindingUrl) {
      console.warn(
        `[hgrp] ${character.label}: avatar.json and avatar.binding.json must both be present; humanoid clips will not move the body`,
      );
    }
    const { facialUrl } = character.source;
    if (facialUrl) {
      attachFacialRig(model, await fetch(facialUrl).then((response) => response.json()));
    }
    const { attachmentsUrl } = character.source;
    const layout = attachmentsUrl
      ? ((await fetch(attachmentsUrl).then((response) => response.json())) as HGRPAttachmentLayout)
      : undefined;
    character.mounts = resolveMounts(model, layout);
    character.weapon = resolveWeaponSlot(model, layout, character.mounts);
    // Placement is derived, never authored per character: the rip's bind pose sits wherever
    // the source scene put it (Pelica's is offset, bounds centre x/z ≈ [-2.07, 4.97], feet at
    // y=0.69; Laevatian's is origin-centred, feet at y=0). Mounted weapons and props are left
    // out: their geometry is in their own node's frame, and a prop parked at the feet must not
    // move where the character stands.
    const bounds = modelBounds(model, new Set(character.mounts.flatMap((m) => m.instances)));
    const { min, max } = bounds;
    character.anchor = [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2];
    character.width = max[0] - min[0];
    character.entity = createCharacterEntity(world, character, bounds);
    // After the anchor, which places the rig's ground origin on the model's feet
    await loadHGRPLightRig(world, character, model);
    await attachHGRPAnimator(world, character);
    await attachHGRPVfx(world, character, model);
    await attachHGRPDisplayEffects(world, character, model);
    // The stage clips come with the model so the character moves as soon as it is on stage:
    // a requested clip, or its Character Info entrance and the states it runs on into
    const requested = requestedClipOf(character);
    const stageClips = requested ? [requested.name] : hgrpEntranceClips(character);
    await Promise.all(stageClips.map((clip) => ensureHGRPClip(character, clip)));
    const { weapon } = character;
    if (weapon) {
      // Character Info shows the signature weapon (专武) where the character has one
      const first = weapon.signatureId ?? weapon.defaultId;
      if (hgrpContent().weapons.some((candidate) => candidate.id === first)) {
        await setHGRPWeapon(world, character, first);
      } else {
        console.warn(`[hgrp] ${character.label}: weapon ${first} is not in the library`);
      }
    }

    await preloadHGRPCharacter(world, character);

    console.log(
      `[hgrp] ${character.label}: ${own.length} own clips, ${character.source.clips.length} in the pool` +
        (stageClips.length > 0 ? `, entering with ${stageClips.join(' -> ')}` : ', bind pose') +
        (model.humanoid ? `, Avatar ${model.humanoid.rig.name}` : '') +
        (character.mounts.length > 0
          ? `, mounts ${character.mounts.map((mount) => mount.name).join(', ')}`
          : ''),
    );
  })()
    .catch((error: unknown) => {
      // A failed load must not stay memoised, or the character can never be switched on again
      loading.delete(assetId);
      throw error;
    })
    .finally(() => {
      loadsInFlight.delete(assetId);
      setLoadProgress(assetId, undefined);
    });
  loadsInFlight.add(assetId);
  loading.set(character.assetId, load);
  return load;
}

// The entity exists from early in the load on (the rest of the load hangs its clips, effects
// and weapon on it), so it does not tell whether the load is done
const loadsInFlight = new Set<string>();

export function isHGRPCharacterLoading(character: HGRPStageCharacter): boolean {
  return loadsInFlight.has(character.assetId);
}

/** Whether the character stands on stage: switched on, and its load finished. */
export function hgrpOnStage(character: HGRPStageCharacter): boolean {
  return (
    character.visible && character.entity !== undefined && !loadsInFlight.has(character.assetId)
  );
}

/**
 * Builds every GPU resource the character draws with on stage while it is still hidden: its
 * meshes, its weapon's, and the effects its clips, weapon and display config play — so it
 * comes on stage drawing from its first frame, where a resource built on first use stalls the
 * frames that compile its pipelines, and the clip it enters with runs on through them.
 */
async function preloadHGRPCharacter(world: World, character: HGRPStageCharacter): Promise<void> {
  const entity = character.entity;
  if (!entity) return;
  const slot = character.weapon;
  const weaponEffects = (slot?.effects ?? []).flat().flatMap((id) => {
    const effectEntity = world.getEntityById(id);
    return effectEntity ? [effectEntity] : [];
  });
  await preloadEntities(
    [entity, ...(slot?.entities ?? []), ...weaponEffects],
    await hgrpDisplayEffects(character),
  );
}

/**
 * Index of `clipName` (an HGRPClipSource name) in the character's attached animations,
 * fetching and joining the clip file first when it is not attached yet.
 */
export async function ensureHGRPClip(
  character: HGRPStageCharacter,
  clipName: string,
): Promise<number> {
  const model = assetRegistry.getAssetDescriptor<'gltf'>(character.assetId)?.rawData as
    | GLTFModel
    | undefined;
  if (!model) throw new Error(`[hgrp] ${character.assetId} is not loaded`);
  const source = character.source.clips.find((clip) => clip.name === clipName);
  if (!source) throw new Error(`[hgrp] ${clipName} is not in the clip pool`);
  // A clip's effects and its props' clips load with it, so they are there from its first frame
  await Promise.all([
    AssetLoader.loadGLTFClips(character.assetId, [source]),
    prepareHGRPClipVfx(character, clipName),
    loadHGRPPropClips(character, clipName),
  ]);
  const index = (model.animations ?? []).findIndex((clip) => clip.name === clipName);
  if (index < 0) throw new Error(`[hgrp] clip ${clipName} attached no animation`);
  return index;
}

export async function setHGRPCharacterVisible(
  world: World,
  character: HGRPStageCharacter,
  visible: boolean,
): Promise<void> {
  character.visible = visible;
  if (visible && !character.entity) {
    const load = loadHGRPCharacter(world, character);
    // Listeners see the in-flight load (isHGRPCharacterLoading) before its result
    emitStageChange();
    try {
      await load;
    } catch (error) {
      character.visible = false;
      emitStageChange();
      throw error;
    }
  }
  // The character may have been switched off again while it loaded
  const shown = character.visible;
  character.entity
    ?.getComponent<WebGPU3DRenderComponent>(WebGPU3DRenderComponent.componentName)
    ?.setVisible(shown);
  if (shown) {
    playHGRPEntrance(character);
  }
  relayoutHGRPStage();
  emitStageChange();
}

// The row re-packs around whoever is on stage, so switching a character off closes its gap
// instead of leaving a hole in the arrangement.
export function relayoutHGRPStage(): void {
  const onStage = hgrpStage.characters.filter(hgrpOnStage);
  const totalWidth =
    onStage.reduce((sum, character) => sum + character.width, 0) +
    CHARACTER_GAP * Math.max(onStage.length - 1, 0);
  let cursorX = -totalWidth / 2;
  for (const character of onStage) {
    character.slot = [cursorX + character.width / 2, 0, 0];
    cursorX += character.width + CHARACTER_GAP;
  }
  applyAllHGRPPlacements();
}

const scratchAnchor = vec3.create();
const scratchQuat = quat.create();

export function applyHGRPPlacement(character: HGRPStageCharacter): void {
  const transform = character.entity?.getComponent<Transform3DComponent>(
    Transform3DComponent.componentName,
  );
  if (!transform) {
    return;
  }
  const { globalScale, groundY } = hgrpStage;
  const worldScale = globalScale * character.scale;
  const { offset, rotation, slot, anchor } = character;

  // Same quaternion construction as Transform3DComponent.getWorldMatrix (degrees in).
  quat.fromEuler(scratchQuat, rotation.x, rotation.y, rotation.z);
  vec3.set(scratchAnchor, anchor[0] * worldScale, anchor[1] * worldScale, anchor[2] * worldScale);
  vec3.transformQuat(scratchAnchor, scratchAnchor, scratchQuat);

  transform.setPosition([
    globalScale * (slot[0] + offset.x) - scratchAnchor[0],
    groundY + globalScale * offset.y - scratchAnchor[1],
    globalScale * (slot[2] + offset.z) - scratchAnchor[2],
  ]);
  transform.setRotation([
    (rotation.x * Math.PI) / 180,
    (rotation.y * Math.PI) / 180,
    (rotation.z * Math.PI) / 180,
  ]);
  transform.setScale([worldScale, worldScale, worldScale]);
}

export function applyAllHGRPPlacements(): void {
  for (const character of hgrpStage.characters) {
    applyHGRPPlacement(character);
  }
}

export function resetHGRPPlacement(character: HGRPStageCharacter): void {
  character.offset.x = 0;
  character.offset.y = 0;
  character.offset.z = 0;
  character.rotation.x = 0;
  character.rotation.y = 0;
  character.rotation.z = 0;
  character.scale = 1;
  applyHGRPPlacement(character);
}
