import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { Mesh3DComponent } from '@ecs/components/physics/mesh/Mesh3DComponent';
import { FacialComponent } from '@ecs/components/rendering/FacialComponent';
import { AnimCurvesComponent } from '@ecs/components/rendering/AnimCurvesComponent';
import { AnimEventsComponent } from '@ecs/components/rendering/AnimEventsComponent';
import { WeatherExposureComponent } from '@ecs/components/environment/WeatherExposureComponent';
import { ParameterToggleComponent } from '@ecs/components/rendering/ParameterToggleComponent';
import { ParameterVisibilityComponent } from '@ecs/components/rendering/ParameterVisibilityComponent';
import { VisibilityParentComponent } from '@ecs/components/rendering/VisibilityParentComponent';
import { AnimGraphComponent } from '@ecs/components/rendering/AnimGraphComponent';
import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import { SocketComponent } from '@ecs/components/rendering/SocketComponent';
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
import type { GLTFDocumentEdits } from '@renderer/assets/gltfEdits';
import {
  effectRenderPreload,
  type ParticleEffectResources,
} from '@ecs/systems/rendering/particles/ParticleEffectSimulation';
import { WebGPURenderSystem } from '@ecs/systems/rendering/WebGPURenderSystem';
import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';
import { ClipEffectsComponent } from '@ecs/components/rendering/ClipEffectsComponent';
import { ParticleEffectComponent } from '@ecs/components/rendering/ParticleEffectComponent';
import type { VfxEffect } from '@renderer/assets/vfx/types';
import { mat4, quat, vec3 } from 'gl-matrix';

import { retainCachedAssets } from '../../app/assetCache';
import {
  hgrpAssetKind,
  hgrpClipFolderOf,
  type HGRPAssetKind,
  type HGRPAssetManifest,
  type HGRPClipIndex,
} from './assetManifest';
import { loadHGRPLightRig } from './lightRig';
import { hgrpPageRequest } from './sceneRequest';
import {
  attachHGRPDisplayEffects,
  attachHGRPWeaponVfx,
  hgrpDisplayEffects,
  playHGRPWeaponChangeEffects,
  setHGRPPotentialEffects,
} from './displayEffects';
import { HGRP_GAMEPLAY_SETTING_NAMES, type HGRPGameplaySettingName } from './gameplaySettings';
import { type HGRPCharacterIdentity, loadHGRPRoster } from './roster';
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
import { attachHGRPVfx, prepareHGRPClipVfx, setHGRPVfxLibrary } from './vfx';
import { createVfxLibrary } from './vfxLibrary';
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

// One clip file of the pool (assets/hgrp/<folder>/clips/<clip>.glb) as one character sees it:
// `own` for the clips in its own folder, listed first under their bare name; the body-type
// sets (`_common/<bodyType>/<clip>`) and every other character's clips (`<folder>/<clip>`)
// follow, so a rig can be driven by any clip on the stage (matched by node path — the shared
// Bip001 chain moves, the rest holds its pose). The pool is a catalogue: a clip's file is
// fetched and joined onto the model the first time it is asked for (ensureHGRPClip), never
// up front — with a thousand clips on the stage, eager loading would cost each character
// gigabytes.
export interface HGRPClipSource {
  name: string;
  url: string;
  own: boolean;
  // From the folder's clips/index.json (scripts/hgrp/convert.mjs): seconds, and whether the
  // clip keys the body's root joint. An overlay that only moves cloth or hair is still in the
  // pool, but never the clip a character starts with.
  duration?: number;
  drivesBody: boolean;
  // The body is solved from muscle curves against the playing character's Avatar; on a
  // character without one only the secondary bones move
  humanoid: boolean;
}

interface HGRPCharacterSource {
  modelUrl: string;
  presetUrl: string;
  textureUrls: Record<string, string>;
  clips: readonly HGRPClipSource[];
  // The character's Unity Avatar and the converter's binding of it to the glb, for the
  // characters that have humanoid clips (scripts/hgrp/convert.mjs)
  avatarUrl?: string;
  avatarBindingUrl?: string;
  // The face rig, resting emotion and blink (facial.json), for the characters with a face rig
  facialUrl?: string;
  // The Character Info light rig (lightRig.ts); three characters have no Character Info
  // prefab in the client build and therefore no rig
  lightingUrl?: string;
  // The converter's binding of the rig's follower anchors to the glb (lightRig.ts)
  lightingBindingUrl?: string;
  // Where the weapons and props the character mounts sit in its glb (scripts/hgrp/attachments.mjs)
  attachmentsUrl?: string;
  // The effects its clips fire, placed on the glb's nodes (scripts/hgrp/vfx.mjs)
  vfxUrl?: string;
  // Its Animator states and what its props play in each (animatorStates.ts)
  animatorUrl?: string;
  // Its world side: skills and their timelines, where their effects mount, body type, movement
  // data (battleData.ts); the characters the export gives a world template
  battleUrl?: string;
  // The props' own clips, by attached animation name (`props/<mount>/<clip>`)
  propClipUrls: Record<string, string>;
  // Its skill camera tracks, by path in the folder (`cameras/<clip>.json`, as battle.json names them)
  skillCameraUrls: Record<string, string>;
  // Its world weapons (worldWeapons.ts), by path in the folder (`world/index.json`, ...)
  worldUrls: Record<string, string>;
}

// attachments.json, as scripts/hgrp/convert.mjs writes it
interface HGRPAttachmentLayout {
  mounts: {
    name: string;
    kind: 'staticWeapon' | 'deco';
    // Node path of the mounted prefab root below the scene root
    path: string;
    // Animator parameter that hides it while >= 0.1 (StaticWeaponHide, Deco<n>Hide), by name
    // and by the hash the clips carry it under
    hideCurve: string | null;
    hideHash: number | null;
  }[];
  // The weapon slot: any weapon of `type` from the library mounts on every socket
  weapon?: {
    type: string;
    default: string;
    // The character's signature weapon (专武), 6-star characters only
    signature: string | null;
    hideCurve: string;
    hideHash: number;
    // Node path of the socket, and the transform from it to the weapon model's origin
    sockets: { path: string; socket: number[] }[];
  };
}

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

// _weapons/index.json, as scripts/hgrp/convert.mjs writes it: every equippable weapon of the
// client's WeaponBasicTable
interface HGRPWeaponIndex {
  weapons: Record<
    string,
    {
      type: string;
      rarity: number;
      name: { en: string; cn: string };
      // The weapon model folder: two weapons may share one (`wpn_funnel_0008` / `_0010` swap
      // prefabs in the client's table)
      model: string;
      signatureOf: string[];
    }
  >;
}

// A weapon of the library (assets/hgrp/_weapons/), shared by every character that mounts it:
// one asset per model, one entity per socket it fills
export interface HGRPWeaponSource {
  id: string;
  // The client's weapon type (`sword`, `funnel`, ...): weapons of one type fit the same sockets
  type: string;
  rarity: number;
  name: { en: string; cn: string };
  model: string;
  // The characters it is the signature weapon of
  signatureOf: readonly string[];
  modelUrl: string;
  presetUrl: string;
  // The max-refinement variant (精炼满级), for the weapons that have one
  refinedUrl: string | undefined;
  // The effects the model carries (weaponEffects.ts), for the weapons that have any
  effectsUrl: string | undefined;
  textureUrls: Record<string, string>;
}

// A weapon's max-refinement variant as the converter writes it: edits of the model, and the
// materials they bring in
interface HGRPWeaponRefined extends GLTFDocumentEdits {
  preset: Pick<HGRPPreset, 'materials'>;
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

export function hgrpWeaponAssetId(weapon: HGRPWeaponSource, refined = false): string {
  return `hgrp_weapon_${weapon.model}${refined ? '_refined' : ''}`;
}

// The weapons a character's slot accepts, rarest first
export function hgrpWeaponsFor(character: HGRPStageCharacter): HGRPWeaponSource[] {
  const type = character.weapon?.type;
  return type
    ? hgrpStage.weapons
        .filter((weapon) => weapon.type === type)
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
  // Bind-pose bounds in model space, what the camera frames; known once the model is loaded
  bounds: ModelBounds | undefined;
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
}

export const hgrpStage = {
  // Uniform scale of the whole layout; 1 = the assets' metre scale. Larger values make the
  // characters fill the camera's orbit range, which is what the detail-inspection sessions
  // need. `?scale=` seeds it, the Stage tab edits it live.
  globalScale: 4,
  // Ground plane height (main.ts createPlane); the characters' feet sit here.
  groundY: -1,
  characters: [] as HGRPStageCharacter[],
  // The weapon library, by id
  weapons: [] as HGRPWeaponSource[],
  // The gameplay settings every character shares (gameplaySettings.ts), by name
  gameplaySettingUrls: {} as Partial<Record<HGRPGameplaySettingName, string>>,
};

// Clear space between two models' bind-pose bounding boxes, in layout metres.
const CHARACTER_GAP = 0.5;

// The characters the HGRP shading was calibrated against lead the roster. The stage opens
// empty: every character, these included, is switched on from the roster.
const LEADING_CHARACTER_FOLDERS = ['pelica', 'laevat', 'ardelia'];

// Every character in the asset manifest is a roster entry, so a newly converted character
// (scripts/hgrp/convert.mjs) appears in the Stage tab without a code change. Only URLs are
// listed — the preset JSON is fetched at load time, so an unswitched character costs nothing
// but its row in the list.
async function fetchHGRPAssetManifest(): Promise<{
  manifest: HGRPAssetManifest;
  url: string;
}> {
  const url = new URL(import.meta.env.VITE_HGRP_MANIFEST, window.location.href).href;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`[hgrp] asset manifest ${url}: HTTP ${response.status}`);
  }
  const manifest = (await response.json()) as HGRPAssetManifest;
  void retainCachedAssets([
    url,
    ...Object.values(manifest.files).map((file) => new URL(file, url).href),
  ]);
  return { manifest, url };
}

function folderOf(path: string): string {
  return path.split('/')[0];
}

function readRoster({
  manifest,
  url: manifestUrl,
}: {
  manifest: HGRPAssetManifest;
  url: string;
}): HGRPStageCharacter[] {
  // Every file of a kind, keyed by its path under the hgrp root, with its URL made absolute
  const byKind = new Map<HGRPAssetKind, Map<string, string>>();
  for (const [path, url] of Object.entries(manifest.files)) {
    const kind = hgrpAssetKind(path);
    if (!kind) continue;
    const files = byKind.get(kind) ?? new Map<string, string>();
    files.set(path, new URL(url, manifestUrl).href);
    byKind.set(kind, files);
  }
  const filesOf = (kind: HGRPAssetKind) => byKind.get(kind) ?? new Map<string, string>();
  const fileIn = (kind: HGRPAssetKind, folder: string, name: string) =>
    filesOf(kind).get(`${folder}/${name}`);

  const inFolder = (kind: HGRPAssetKind) => {
    const byFolder = new Map<string, Record<string, string>>();
    for (const [path, url] of filesOf(kind)) {
      const folder = folderOf(path);
      const urls = byFolder.get(folder) ?? {};
      urls[path.slice(folder.length + 1)] = url;
      byFolder.set(folder, urls);
    }
    return byFolder;
  };
  const skillCameraUrlsByFolder = inFolder('skillCamera');
  const worldUrlsByFolder = inFolder('worldWeapon');

  const propClipUrlsByFolder = new Map<string, Record<string, string>>();
  for (const [path, url] of filesOf('propClip')) {
    const folder = folderOf(path);
    const urls = propClipUrlsByFolder.get(folder) ?? {};
    urls[path.slice(`${folder}/clips/`.length).replace(/\.glb$/, '')] = url;
    propClipUrlsByFolder.set(folder, urls);
  }

  const textureUrlsByFolder = new Map<string, Record<string, string>>();
  for (const [path, url] of filesOf('texture')) {
    const folder = folderOf(path);
    const urls = textureUrlsByFolder.get(folder) ?? {};
    urls[path.split('/').pop()!] = url;
    textureUrlsByFolder.set(folder, urls);
  }

  // Clips live beside the model they were baked against, one glTF file per clip
  // (scripts/hgrp/convert.mjs, from the export's clip FBX files), and are joined onto a model
  // by node path when first selected — the model glb is never rewritten for a clip. Every clip
  // on the stage is one pool: a character lists its own first, then the shared body-type sets,
  // then everyone else's.
  const clipInfo = new Map<string, HGRPClipIndex['clips'][number]>();
  for (const [folder, index] of Object.entries(manifest.clipIndexes)) {
    for (const clip of index.clips) clipInfo.set(`${folder}/${clip.name}`, clip);
  }
  const clipPool = [...filesOf('clip')]
    .map(([path, url]) => {
      const folder = hgrpClipFolderOf(path);
      const clip = path
        .split('/')
        .pop()!
        .replace(/\.glb$/, '');
      const info = clipInfo.get(`${folder}/${clip}`);
      return {
        folder,
        clip,
        url,
        duration: info?.duration,
        drivesBody: info?.drivesBody ?? true,
        humanoid: info?.humanoid ?? false,
      };
    })
    .sort((a, b) => a.folder.localeCompare(b.folder) || a.clip.localeCompare(b.clip));
  const shared = (entry: { folder: string }) => (entry.folder.startsWith('_') ? 0 : 1);
  const clipsFor = (folder: string): HGRPClipSource[] => [
    ...clipPool
      .filter((entry) => entry.folder === folder)
      .map((entry) => ({ ...entry, name: entry.clip, own: true })),
    ...clipPool
      .filter((entry) => entry.folder !== folder)
      .sort((a, b) => shared(a) - shared(b))
      .map((entry) => ({ ...entry, name: `${entry.folder}/${entry.clip}`, own: false })),
  ];

  const roster: { folder: string; character: HGRPStageCharacter }[] = [];
  for (const [path, modelUrl] of filesOf('model')) {
    const folder = folderOf(path);
    const presetUrl = fileIn('preset', folder, 'preset.json');
    if (!presetUrl) {
      console.warn(`[hgrp] ${folder} has no preset.json, skipped`);
      continue;
    }
    roster.push({
      folder,
      character: {
        assetId: `hgrp_${folder}`,
        label: folder,
        identity: undefined,
        source: {
          modelUrl,
          presetUrl,
          textureUrls: textureUrlsByFolder.get(folder) ?? {},
          clips: clipsFor(folder),
          avatarUrl: fileIn('avatar', folder, 'avatar.json'),
          avatarBindingUrl: fileIn('avatarBinding', folder, 'avatar.binding.json'),
          facialUrl: fileIn('facial', folder, 'facial.json'),
          lightingUrl: fileIn('lighting', folder, 'lighting.json'),
          lightingBindingUrl: fileIn('lightingBinding', folder, 'lighting.binding.json'),
          attachmentsUrl: fileIn('attachments', folder, 'attachments.json'),
          vfxUrl: fileIn('vfxTriggers', folder, 'vfx.json'),
          animatorUrl: fileIn('animator', folder, 'animator.json'),
          battleUrl: fileIn('battle', folder, 'battle.json'),
          propClipUrls: propClipUrlsByFolder.get(folder) ?? {},
          skillCameraUrls: skillCameraUrlsByFolder.get(folder) ?? {},
          worldUrls: worldUrlsByFolder.get(folder) ?? {},
        },
        entity: undefined,
        visible: false,
        anchor: [0, 0, 0],
        width: 0,
        bounds: undefined,
        slot: [0, 0, 0],
        offset: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: 1,
        weaponVisible: true,
        maxPotential: characterFlags().maxPotential ?? false,
        mounts: [],
        weapon: undefined,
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

function readGameplaySettingUrls({
  manifest,
  url: manifestUrl,
}: {
  manifest: HGRPAssetManifest;
  url: string;
}): Partial<Record<HGRPGameplaySettingName, string>> {
  const urls: Partial<Record<HGRPGameplaySettingName, string>> = {};
  for (const name of HGRP_GAMEPLAY_SETTING_NAMES) {
    const file = manifest.files[`_global/${name}.json`];
    if (file) urls[name] = new URL(file, manifestUrl).href;
  }
  return urls;
}

// The weapon library: every weapon of _weapons/index.json, with the files of its model
async function readWeapons({
  manifest,
  url: manifestUrl,
}: {
  manifest: HGRPAssetManifest;
  url: string;
}): Promise<HGRPWeaponSource[]> {
  const urls = new Map<string, string>();
  const textureUrls: Record<string, string> = {};
  let indexUrl: string | undefined;
  for (const [path, url] of Object.entries(manifest.files)) {
    const kind = hgrpAssetKind(path);
    const href = new URL(url, manifestUrl).href;
    if (kind === 'weaponIndex') indexUrl = href;
    else if (kind === 'weaponTexture') textureUrls[path.split('/').pop()!] = href;
    else if (
      kind === 'weaponModel' ||
      kind === 'weaponPreset' ||
      kind === 'weaponRefined' ||
      kind === 'weaponEffects'
    ) {
      urls.set(path, href);
    }
  }
  if (!indexUrl) return [];
  const index = (await (await fetch(indexUrl)).json()) as HGRPWeaponIndex;
  return Object.entries(index.weapons).flatMap(([id, weapon]) => {
    const modelUrl = urls.get(`_weapons/${weapon.model}/${weapon.model}.glb`);
    const presetUrl = urls.get(`_weapons/${weapon.model}/preset.json`);
    if (!modelUrl || !presetUrl) {
      console.warn(`[hgrp] weapon ${id}: model ${weapon.model} is not in the asset manifest`);
      return [];
    }
    const refinedUrl = urls.get(`_weapons/${weapon.model}/refined.json`);
    const effectsUrl = urls.get(`_weapons/${weapon.model}/effects.json`);
    return [{ id, ...weapon, modelUrl, presetUrl, refinedUrl, effectsUrl, textureUrls }];
  });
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
  const manifest = await fetchHGRPAssetManifest();
  hgrpStage.characters = readRoster(manifest);
  const identities = await loadHGRPRoster(manifest.manifest, manifest.url);
  for (const character of hgrpStage.characters) {
    character.identity = identities.get(character.label);
  }
  hgrpStage.weapons = await readWeapons(manifest);
  hgrpStage.gameplaySettingUrls = readGameplaySettingUrls(manifest);
  setHGRPVfxLibrary(createVfxLibrary(manifest.manifest, manifest.url));
  setHGRPWeatherSource(manifest.manifest, manifest.url);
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

export interface ModelBounds {
  min: [number, number, number];
  max: [number, number, number];
}

export interface WorldSphere {
  center: [number, number, number];
  radius: number;
}

const scratchPoint = vec3.create();
const scratchMatrix = mat4.create();

function worldMatrixOf(character: HGRPStageCharacter): Float32Array | undefined {
  return character.entity
    ?.getComponent<Transform3DComponent>(Transform3DComponent.componentName)
    ?.getWorldMatrix();
}

/**
 * The character's bind-pose bounds as a world-space sphere: the box centre through the
 * entity's transform, the half-diagonal scaled by the world scale. A sphere is what the
 * camera frames and what a double-click picks against — the pose moves limbs, but the
 * bind-pose box of a standing character stays a fair envelope for both.
 */
export function hgrpCharacterSphere(character: HGRPStageCharacter): WorldSphere | undefined {
  const bounds = character.bounds;
  const world = worldMatrixOf(character);
  if (!bounds || !world) return undefined;
  const { min, max } = bounds;
  vec3.set(scratchPoint, (min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
  vec3.transformMat4(scratchPoint, scratchPoint, world);
  const worldScale = hgrpStage.globalScale * character.scale;
  const radius = (vec3.distance(min, max) / 2) * worldScale;
  return { center: [scratchPoint[0], scratchPoint[1], scratchPoint[2]], radius };
}

// The export's head joint; the face materials already shade in its frame
const HEAD_JOINT = 'Bip001_Head';

/**
 * A world-space sphere around the character's head, posed as it is this frame: the head
 * joint's position from the skeleton's composed node matrices, with a radius taken as a share
 * of the character's height. Undefined until the first animation tick has composed the pose.
 */
export function hgrpCharacterHeadSphere(character: HGRPStageCharacter): WorldSphere | undefined {
  const bounds = character.bounds;
  const world = worldMatrixOf(character);
  const skeleton = character.entity?.getComponent<SkeletonComponent>(
    SkeletonComponent.componentName,
  );
  const model = assetRegistry.getAssetDescriptor<'gltf'>(character.assetId)?.rawData as
    | GLTFModel
    | undefined;
  const index = model?.nodes?.findIndex((node) => node.name === HEAD_JOINT) ?? -1;
  if (!bounds || !world || !skeleton?.worldMatrices || index < 0) return undefined;
  mat4.multiply(
    scratchMatrix,
    world,
    skeleton.worldMatrices.subarray(index * 16, index * 16 + 16) as Float32Array,
  );
  const worldScale = hgrpStage.globalScale * character.scale;
  const height = bounds.max[1] - bounds.min[1];
  return {
    center: [scratchMatrix[12], scratchMatrix[13], scratchMatrix[14]],
    radius: height * 0.09 * worldScale,
  };
}

/**
 * Union of the character's own primitives' bind-pose bounds — a mounted weapon or prop is left
 * out: its geometry is in its own node's frame, and a prop parked at the feet must not move
 * where the character stands.
 *
 * Placement must be derived rather than authored per character: the rip's bind pose sits
 * wherever the source scene put it — Pelica's is offset (bounds centre x/z ≈ [-2.07, 4.97],
 * feet at y=0.69) while Laevatian's is already origin-centred with feet at y=0. Hardcoding
 * one character's offset silently misplaces every other.
 */
function modelBounds(model: GLTFModel, mounts: readonly HGRPStageMount[]): ModelBounds {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const mounted = new Set(mounts.flatMap((mount) => mount.instances));
  const meshes = new Set(
    model.instances.flatMap((instance, index) => (mounted.has(index) ? [] : [instance.meshIndex])),
  );
  for (const meshIndex of meshes) {
    for (const primitive of model.meshes[meshIndex].primitives) {
      const { min: pMin, max: pMax } = primitive.geometry.bounds;
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis], pMin[axis]);
        max[axis] = Math.max(max[axis], pMax[axis]);
      }
    }
  }
  return { min, max };
}

function createCharacterEntity(world: World, character: HGRPStageCharacter): Entity {
  const entity = world.createEntity('object');
  entity.setLabel(character.label);

  entity.addComponent(
    world.createComponent(Mesh3DComponent, {
      descriptor: { type: 'gltf', primitiveType: 'triangle-list', assetId: character.assetId },
    }),
  );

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
  for (const mesh of model?.meshes ?? []) {
    for (const primitive of mesh.primitives) {
      const material = primitive.material;
      if (material?.materialType === 'hgrp' && material.gate === 'maxPotential') {
        material.enabled = on;
      }
    }
  }
  await setHGRPPotentialEffects(world, character, on);
  emitStageChange();
}

// A weapon's model is loaded once per variant and shared by every character that mounts it.
// The refined variant is the same glb with its edits applied, registered as an asset of its own.
const weaponLoads = new Map<string, Promise<void>>();

function loadHGRPWeapon(weapon: HGRPWeaponSource, refined: boolean): Promise<void> {
  const assetId = hgrpWeaponAssetId(weapon, refined);
  let load = weaponLoads.get(assetId);
  if (!load) {
    load = (async () => {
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
    })();
    load.catch(() => weaponLoads.delete(assetId));
    weaponLoads.set(assetId, load);
  }
  return load;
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
  const weapon = hgrpStage.weapons.find((candidate) => candidate.id === weaponId);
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
    const entity = world.createEntity('object');
    entity.setLabel(`${character.label}/${weapon.id}`);
    entity.addComponent(
      world.createComponent(Mesh3DComponent, {
        descriptor: { type: 'gltf', primitiveType: 'triangle-list', assetId },
      }),
    );
    entity.addComponent(
      world.createComponent(Transform3DComponent, {
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      }),
    );
    entity.addComponent(
      world.createComponent(SocketComponent, {
        host: host.id,
        node: socket.node,
        local: socket.local,
      }),
    );
    // A skinned weapon (the funnels) is posed from its own skeleton, in its bind pose
    if (model?.nodes) {
      entity.addComponent(world.createComponent(SkeletonComponent, {}));
    }
    // Drawn with the character, and with the prop whose prefab holds its socket
    entity.addComponent(
      world.createComponent(VisibilityParentComponent, { parent: host.id, part: socket.host }),
    );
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
    entity.addComponent(world.createComponent(WebGPU3DRenderComponent, { visible: false }));
    world.addEntity(entity);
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
    const { min, max } = modelBounds(model, character.mounts);
    character.bounds = { min, max };
    character.anchor = [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2];
    character.width = max[0] - min[0];
    character.entity = createCharacterEntity(world, character);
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
      if (hgrpStage.weapons.some((candidate) => candidate.id === first)) {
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
  const effects: { effect: VfxEffect; resources: ParticleEffectResources }[] = [
    ...(entity.tryGetComponent(ClipEffectsComponent)?.effects.values() ?? []),
    ...(slot?.effects ?? []).flat().flatMap((id) => {
      const effectEntity = world.getEntityById(id);
      const fx = effectEntity?.tryGetComponent(ParticleEffectComponent);
      return fx ? [fx] : [];
    }),
    ...(await hgrpDisplayEffects(character)),
  ];
  const drawn = effects.map(({ effect, resources }) => effectRenderPreload(effect, resources));
  await WebGPURenderSystem.getInstance().preload({
    entities: [entity, ...(slot?.entities ?? [])],
    models: drawn.flatMap(({ models }) => models),
    particles: drawn.flatMap(({ particles }) => particles),
  });
}

// Attaching a clip is a fetch plus a join, so a clip is attached once per character however
// often the panel asks for it, and two asks in flight share the same load.
const attaching = new Map<string, Promise<number>>();

/**
 * Index of `clipName` (an HGRPClipSource name) in the character's attached animations,
 * fetching and joining the clip file first when it is not attached yet.
 */
export function ensureHGRPClip(character: HGRPStageCharacter, clipName: string): Promise<number> {
  const model = assetRegistry.getAssetDescriptor<'gltf'>(character.assetId)?.rawData as
    | GLTFModel
    | undefined;
  if (!model) {
    return Promise.reject(new Error(`[hgrp] ${character.assetId} is not loaded`));
  }
  // A clip's effects and its props' clips load with it, so they are there from its first frame
  const effects = Promise.all([
    prepareHGRPClipVfx(character, clipName),
    loadHGRPPropClips(character, clipName),
  ]);
  const attached = (model.animations ?? []).findIndex((clip) => clip.name === clipName);
  if (attached >= 0) {
    return effects.then(() => attached);
  }
  const key = `${character.assetId}\n${clipName}`;
  const inFlight = attaching.get(key);
  if (inFlight) {
    return inFlight;
  }
  const source = character.source.clips.find((clip) => clip.name === clipName);
  if (!source) {
    return Promise.reject(new Error(`[hgrp] ${clipName} is not in the clip pool`));
  }
  const load = Promise.all([AssetLoader.loadGLTFClips(character.assetId, [source]), effects])
    .then(() => {
      const index = (model.animations ?? []).findIndex((clip) => clip.name === clipName);
      if (index < 0) {
        throw new Error(`[hgrp] clip ${clipName} attached no animation`);
      }
      return index;
    })
    .finally(() => {
      attaching.delete(key);
    });
  attaching.set(key, load);
  return load;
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
