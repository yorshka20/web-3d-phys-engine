import { Mesh3DComponent } from '@ecs/components/physics/mesh/Mesh3DComponent';
import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { MeshRenderComponent } from '@ecs/components/rendering/render/MeshRenderComponent';
import { ModelBoundsComponent } from '@ecs/components/rendering/ModelBoundsComponent';
import { SkeletonComponent } from '@ecs/components/rendering/SkeletonComponent';
import { ActiveCameraTag } from '@ecs/components/rendering/camera/ActiveCameraTag';
import type { Entity } from '@ecs/core/ecs/Entity';
import { World } from '@ecs/core/ecs/World';
import {
  enclosingSphere,
  entityWorldScale,
  entityWorldSphere,
  jointWorldPosition,
  type WorldSphere,
} from '@ecs/utils/worldBounds';
import { readJson, urlByteSource } from '@renderer/assets/download';
import type { AssetLoadProgress } from '@renderer/webGPU/core/AssetLoader';
import type { AnimatedModel } from '@animation/rig';
import { clipSourceOf } from '@animation/graph/clipSource';
import { AnimGraphComponent } from '@ecs/components/rendering/AnimGraphComponent';
import { playClip, playGraph } from '@ecs/entities/clipPlayback';
import type { RendererExtensions } from '@renderer/webGPU/core/materialFamily';
import { WUWA_HEAD_JOINT } from '@wuwa/render/material/descriptor';
import { createWuwaMaterialFamily } from '@wuwa/render/family';
import { loadWuwaModel } from '@wuwa/prefabs/model';
import { loadWuwaClip, wuwaClipGraph } from '@wuwa/prefabs/clips';
import { loadWuwaSwap, type WuwaSwapMaterials } from '@wuwa/prefabs/swap';
import { wuwaSwappedPreset } from '@wuwa/render/material/swap';
import type { WuwaAttachmentKind, WuwaMaterialSwap, WuwaPreset } from '@wuwa/formats/preset';
import { attachWuwaModel } from '@wuwa/prefabs/attachments';
import { setWuwaPartVisible, type WuwaModelPart, wuwaParts } from '@wuwa/prefabs/parts';
import { modelBounds, type ModelBounds } from '@renderer/assets/modelBounds';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';
import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';
import { createStore } from 'zustand/vanilla';

import type { CameraConfig, StageSetup } from '../../app/boot';
import { onSceneDoubleClick } from '../../ui/camera/pick';
import { cameraViews, setFocusProvider } from '../../ui/camera/views';
import { applyFloorSettings, floorSettings } from '../backdrop';
import {
  wuwaAssetUrl,
  wuwaCharacters,
  type WuwaAssetManifest,
  type WuwaCharacterEntry,
  type WuwaClipIndex,
  type WuwaClipRow,
} from './manifest';

// The Wuthering Waves character stage (`?stage=wuwa`, `&character=a,b` picks who is on stage
// first). The roster is whatever the cooked set under assets/wuwa holds, read from its
// manifest. Any number of characters stand on stage at once, side by side in a row that
// re-packs around whoever is on it; a character's model is fetched the first time it goes on.

// A character stands about 1.6 m tall on the floor: the orbit looks at its chest
export const WUWA_CAMERA: CameraConfig = {
  target: [0, -0.2, 0],
  distance: 9,
  elevationDegrees: 8,
  fov: 30,
};

// What the renderer is created with to draw the wuwa materials
export function wuwaRendererExtensions(): RendererExtensions {
  return { materialFamilies: [createWuwaMaterialFamily()] };
}

export interface WuwaStageState {
  // The set's manifest and where it was read from, against which its file URLs resolve
  manifest: WuwaAssetManifest;
  manifestUrl: string;
  characters: readonly WuwaCharacterEntry[];
  // The characters on stage, in row order, and those whose model is being fetched
  onStage: readonly string[];
  loading: readonly string[];
  // How far each loading character's files have come
  progress: Readonly<Record<string, AssetLoadProgress>>;
  // The character the camera keys act on; none frames the whole row
  focused: string;
  // What each character on stage plays: its clips once their index is read, the one picked
  clips: Readonly<Record<string, readonly WuwaClipRow[]>>;
  playback: Readonly<Record<string, WuwaPlayback>>;
  // The material swaps of each character on stage, and which holds
  swaps: Readonly<Record<string, WuwaSwaps>>;
  // What of each character on stage can be shown and hidden: its parts and what it carries
  parts: Readonly<Record<string, readonly WuwaPartRow[]>>;
  attachments: Readonly<Record<string, readonly WuwaAttachmentRow[]>>;
}

/** A part of a character's model (preset.json `parts`): its sections with all their passes. */
export interface WuwaPartRow {
  id: string;
  hideable: boolean;
  visible: boolean;
}

/** A model a character carries (preset.json `attachments`). */
export interface WuwaAttachmentRow {
  id: string;
  kind: WuwaAttachmentKind;
  status: 'loading' | 'ready' | 'failed';
  visible: boolean;
}

export interface WuwaSwaps {
  rows: readonly WuwaSwapRow[];
  // The controller whose materials are drawn; empty: the character's own
  active: string;
  // The controller whose textures are loading
  pending: string;
}

/** A material swap as the workbench lists it. */
export interface WuwaSwapRow {
  controller: string;
  apply: WuwaMaterialSwap['apply'];
  dataType: WuwaMaterialSwap['dataType'];
  time: WuwaMaterialSwap['time'];
  keep: boolean;
  // Slots the swap names, and of those the ones left as they are (wuwaSwappedPreset): a shared
  // effect material the cook does not carry, or a base material the family does not draw
  slots: number;
  skipped: number;
}

export interface WuwaPlayback {
  // Empty: the bind pose
  clip: string;
  loop: boolean;
  playing: boolean;
  speed: number;
}

/** The stage's state, which the workbench reads; only the stage writes it. */
export const wuwaStage = createStore<WuwaStageState>()(() => ({
  manifest: { files: {} },
  manifestUrl: '',
  characters: [],
  onStage: [],
  loading: [],
  progress: {},
  focused: '',
  clips: {},
  playback: {},
  swaps: {},
  parts: {},
  attachments: {},
}));

export interface WuwaControls {
  world: World;
  // Puts the character on stage when it is not, and focuses it
  showCharacter(id: string): Promise<void>;
  setOnStage(id: string, onStage: boolean): Promise<void>;
  focus(id: string): void;
  // Plays one of the character's clips by hand (empty: the bind pose), loading it first
  playClip(id: string, clip: string): Promise<void>;
  setPlayback(
    id: string,
    playback: Partial<Pick<WuwaPlayback, 'loop' | 'playing' | 'speed'>>,
  ): void;
  seek(id: string, time: number): void;
  // Where the character's clip is, in seconds
  playhead(id: string): number;
  // Draws the character under one of its material swaps (empty: its own materials)
  applySwap(id: string, controller: string): Promise<void>;
  // Shows or hides a part of the character's model (a part that is not hideable refuses), or a
  // model it carries; the lists are the stage state's `parts` / `attachments`
  setPartVisible(id: string, part: string, visible: boolean): void;
  setAttachmentVisible(id: string, attachment: string, visible: boolean): void;
}

interface StagedCharacter {
  entity: Entity;
  // Bind-pose bounds in model space; the row spaces characters by their width
  bounds: ModelBounds;
  // The head joint's node, which the face close-up frames; -1 when the rig has none
  head: number;
  preset: WuwaPreset;
  // The swap drawn, once its materials are in place
  swap?: WuwaSwapMaterials;
  parts: readonly WuwaModelPart[];
  // The entities of its attachments, by attachment id, once loaded
  attachments: Map<string, Entity>;
}

// Clear space between two characters' bind-pose boxes, in metres
const CHARACTER_GAP = 0.5;
// World units per metre, as the HGRP stage lays its characters out: the floor's cells and the
// orbit's range are sized for it, and the effect shaders measure metres through it
const STAGE_SCALE = 4;

const staged = new Map<string, StagedCharacter>();

export async function createWuwaStage(
  world: World,
  mountUI: (controls: WuwaControls) => void,
): Promise<StageSetup> {
  sceneSettings.clearColor = [0.06, 0.06, 0.065];
  sceneSettings.worldUnitsPerMetre = STAGE_SCALE;
  // The character screen's light (UI_SKY2, kb wuwa render-pipeline/lighting.md §3.1, §6):
  // KuroCharRimDir, elevation 30°, turned from the screen's character facing UE −X to ours, +Z
  // (a +90° turn about Y); its exposure is 1, through Kuro's own tone curve
  sceneSettings.lightDirection = [-0.496732, 0.5, 0.709406];
  sceneSettings.exposure = 1;
  sceneSettings.tonemap = 'kuro';
  applyFloorSettings();
  installFocus(world);

  const controls: WuwaControls = {
    world,
    showCharacter: async (id) => {
      if (!wuwaStage.getState().onStage.includes(id)) await setOnStage(world, id, true);
      focus(id);
    },
    // A character switched on takes the frame from the home angles, so it is never added off
    // screen or seen from behind
    setOnStage: async (id, onStage) => {
      await setOnStage(world, id, onStage);
      if (onStage) cameraViews().focus({ resetAngles: true });
    },
    focus,
    playClip: (id, clip) => playCharacterClip(id, clip),
    setPlayback,
    seek: (id, time) => graphOf(id)?.posing?.seek(time),
    playhead,
    applySwap,
    setPartVisible,
    setAttachmentVisible,
  };
  mountUI(controls);

  const manifestUrl = new URL(import.meta.env.VITE_WUWA_MANIFEST, window.location.href).href;
  const response = await fetch(manifestUrl);
  if (!response.ok) {
    throw new Error(`[wuwa] manifest ${manifestUrl}: ${response.status} ${response.statusText}`);
  }
  const manifest = (await response.json()) as WuwaAssetManifest;
  const characters = wuwaCharacters(manifest, manifestUrl);
  wuwaStage.setState({ manifest, manifestUrl, characters });
  if (characters.length === 0) {
    console.warn('[wuwa] the asset set holds no character: cook one as assets/wuwa/<id>/<id>.glb');
    return { ownsUI: true };
  }
  const requested = (new URLSearchParams(window.location.search).get('character') ?? '')
    .split(',')
    .filter((id) => characters.some((entry) => entry.id === id));
  const first = requested.length > 0 ? requested : [characters[0].id];
  // The textures are decoded for the device's block formats, known once the renderer runs
  const started = async () => {
    await Promise.all(first.map((id) => setOnStage(world, id, true)));
    cameraViews().focus({ resetAngles: true, animate: false });
  };
  return {
    ownsUI: true,
    started: () => void started().catch((error) => console.error('[wuwa]', error)),
  };
}

async function setOnStage(world: World, id: string, onStage: boolean): Promise<void> {
  const state = wuwaStage.getState();
  if (!onStage) {
    const character = staged.get(id);
    if (character) world.removeEntity(character.entity);
    character?.swap?.release();
    staged.delete(id);
    const { [id]: _clips, ...clips } = state.clips;
    const { [id]: _playback, ...playback } = state.playback;
    const { [id]: _swaps, ...swaps } = state.swaps;
    const { [id]: _parts, ...parts } = state.parts;
    const { [id]: _attachments, ...attachments } = state.attachments;
    wuwaStage.setState({
      onStage: state.onStage.filter((entry) => entry !== id),
      focused: state.focused === id ? '' : state.focused,
      clips,
      playback,
      swaps,
      parts,
      attachments,
    });
    relayout();
    return;
  }
  if (state.onStage.includes(id) || state.loading.includes(id)) return;
  const character = state.characters.find((entry) => entry.id === id);
  if (!character) throw new Error(`[wuwa] no character "${id}" in the asset set`);
  const assetId = `wuwa_${character.id}`;
  wuwaStage.setState({ loading: [...state.loading, id] });
  let preset: WuwaPreset;
  try {
    preset = await loadCharacterModel(character, assetId);
  } finally {
    receivedProgress.delete(id);
    const { loading, progress } = wuwaStage.getState();
    const { [id]: _done, ...rest } = progress;
    wuwaStage.setState({ loading: loading.filter((entry) => entry !== id), progress: rest });
  }
  const model = AssetLoader.getAssetData<'gltf'>(assetId);
  if (!model) throw new Error(`[wuwa] ${id}: the model did not load`);
  const bounds = modelBounds(model);

  const entity = world.createEntity('object');
  entity.setLabel(assetId);
  entity.addComponent(
    world.createComponent(Mesh3DComponent, {
      descriptor: { type: 'gltf', primitiveType: 'triangle-list', assetId },
    }),
  );
  entity.addComponent(
    world.createComponent(Transform3DComponent, {
      position: [0, floorSettings.height, 0],
      rotation: [0, 0, 0],
      scale: [STAGE_SCALE, STAGE_SCALE, STAGE_SCALE],
    }),
  );
  entity.addComponent(world.createComponent(MeshRenderComponent, {}));
  // Every section is skinned: without a skeleton its draws have no joint palette. It holds the
  // bind pose until something plays on it
  entity.addComponent(world.createComponent(SkeletonComponent, {}));
  entity.addComponent(world.createComponent(AnimGraphComponent, {}));
  entity.addComponent(world.createComponent(ModelBoundsComponent, { bounds }));
  world.addEntity(entity);
  const head = model.nodes?.findIndex((node) => node.name === WUWA_HEAD_JOINT) ?? -1;
  const parts = wuwaParts(preset, model);
  const staging: StagedCharacter = { entity, bounds, head, preset, parts, attachments: new Map() };
  staged.set(id, staging);
  // Row order is roster order, whatever order the loads finish in
  const order = wuwaStage.getState().characters.map((entry) => entry.id);
  const next = [...wuwaStage.getState().onStage, id].sort(
    (a, b) => order.indexOf(a) - order.indexOf(b),
  );
  wuwaStage.setState({
    onStage: next,
    playback: {
      ...wuwaStage.getState().playback,
      [id]: { clip: '', loop: true, playing: true, speed: 1 },
    },
    swaps: {
      ...wuwaStage.getState().swaps,
      [id]: {
        rows: (preset.materialSwaps ?? []).map((swap) => swapRow(preset, swap)),
        active: '',
        pending: '',
      },
    },
    parts: {
      ...wuwaStage.getState().parts,
      [id]: parts.map(({ id: part, hideable }) => ({ id: part, hideable, visible: true })),
    },
    attachments: {
      ...wuwaStage.getState().attachments,
      [id]: (preset.attachments ?? []).map(({ id: attachment, kind }) => ({
        id: attachment,
        kind,
        status: 'loading' as const,
        visible: true,
      })),
    },
  });
  relayout();
  void loadAttachments(world, id, staging, model);
  if (character.clips) {
    const index = await readJson<WuwaClipIndex>(urlByteSource(character.clips));
    if (staged.has(id)) {
      wuwaStage.setState({ clips: { ...wuwaStage.getState().clips, [id]: index.clips } });
    }
  }
}

// The row re-packs around whoever is on stage, so taking a character off closes its gap. Each
// stands with its bounds' centre in x/z on its slot and its model origin on the floor. The row is
// laid out in metres and scaled into the world with the characters.
function relayout(): void {
  const row = wuwaStage.getState().onStage.flatMap((id) => staged.get(id) ?? []);
  const width = ({ bounds }: StagedCharacter) => bounds.max[0] - bounds.min[0];
  const total =
    row.reduce((sum, character) => sum + width(character), 0) +
    CHARACTER_GAP * Math.max(row.length - 1, 0);
  let cursor = -total / 2;
  for (const character of row) {
    const { min, max } = character.bounds;
    const slot = cursor + width(character) / 2;
    character.entity
      .getComponent<Transform3DComponent>(Transform3DComponent.componentName)
      .setPosition([
        STAGE_SCALE * (slot - (min[0] + max[0]) / 2),
        floorSettings.height,
        -STAGE_SCALE * ((min[2] + max[2]) / 2),
      ]);
    cursor += width(character) + CHARACTER_GAP;
  }
}

function focus(id: string): void {
  if (!staged.has(id)) return;
  wuwaStage.setState({ focused: id });
  cameraViews().focus();
}

function sphereOf(id: string): WorldSphere | undefined {
  const character = staged.get(id);
  return character && entityWorldSphere(character.entity);
}

function headSphere(id: string): WorldSphere | undefined {
  const character = staged.get(id);
  if (!character) return undefined;
  const center = jointWorldPosition(character.entity, character.head);
  const scale = entityWorldScale(character.entity);
  if (!center || !scale) return undefined;
  const { min, max } = character.bounds;
  return { center, radius: (max[1] - min[1]) * 0.09 * scale };
}

// A file of the set by its path below the set's root
function setFile(path: string) {
  const { manifest, manifestUrl } = wuwaStage.getState();
  const url = wuwaAssetUrl(manifest, manifestUrl, path);
  return url === undefined ? undefined : urlByteSource(url);
}

function loadCharacterModel(character: WuwaCharacterEntry, assetId: string): Promise<WuwaPreset> {
  return loadWuwaModel({
    assetId,
    model: urlByteSource(character.model),
    preset: urlByteSource(character.preset),
    file: setFile,
    priority: 'high',
    onProgress: (progress) => reportProgress(character.id, progress),
  });
}

/** What F, the presets and the face close-up frame, and the double-click that focuses. */
function installFocus(world: World): void {
  const focusedOrFirst = () => {
    const { focused, onStage } = wuwaStage.getState();
    return focused || onStage[0];
  };
  setFocusProvider({
    body: () => {
      const { focused, onStage } = wuwaStage.getState();
      if (focused) return sphereOf(focused);
      return enclosingSphere(onStage.flatMap((id) => sphereOf(id) ?? []));
    },
    head: () => {
      const id = focusedOrFirst();
      return id ? headSphere(id) : undefined;
    },
  });
  const camera = world.getEntitiesWithComponents([ActiveCameraTag])[0] as Entity | undefined;
  if (!camera) return;
  onSceneDoubleClick(
    camera,
    () =>
      wuwaStage.getState().onStage.flatMap((id) => {
        const sphere = sphereOf(id);
        return sphere ? [{ item: id, sphere }] : [];
      }),
    focus,
  );
}

function graphOf(id: string): AnimGraphComponent | undefined {
  return staged.get(id)?.entity.tryGetComponent(AnimGraphComponent);
}

async function playCharacterClip(id: string, clip: string): Promise<void> {
  const character = staged.get(id);
  const entry = wuwaStage.getState().characters.find((candidate) => candidate.id === id);
  const playback = wuwaStage.getState().playback[id];
  if (!character || !entry || !playback) return;
  if (clip === '') {
    playGraph(character.entity, undefined);
  } else {
    const rows = wuwaStage.getState().clips[id] ?? [];
    if (!entry.clips) throw new Error(`[wuwa] ${id} has no clips`);
    await loadWuwaClip({ assetId: `wuwa_${id}`, rows, clip, index: entry.clips });
    if (!staged.has(id)) return;
    playClip(character.entity, clipGraph(id, clip, playback.loop), {
      clip,
      state: undefined,
      loop: playback.loop,
    });
  }
  setPlayback(id, {});
  wuwaStage.setState({
    playback: { ...wuwaStage.getState().playback, [id]: { ...playback, clip } },
  });
}

function clipGraph(id: string, clip: string, loop: boolean) {
  return wuwaClipGraph(wuwaStage.getState().clips[id] ?? [], clip, loop);
}

function setPlayback(
  id: string,
  change: Partial<Pick<WuwaPlayback, 'loop' | 'playing' | 'speed'>>,
): void {
  const playback = wuwaStage.getState().playback[id];
  const graph = graphOf(id);
  if (!playback || !graph) return;
  const next = { ...playback, ...change };
  graph.playing = next.playing;
  graph.speed = next.speed;
  wuwaStage.setState({ playback: { ...wuwaStage.getState().playback, [id]: next } });
  // A change of looping replays the clip from where it is
  if (change.loop !== undefined && change.loop !== playback.loop && next.clip !== '') {
    const entity = staged.get(id)!.entity;
    const time = playhead(id);
    playClip(
      entity,
      clipGraph(id, next.clip, next.loop),
      {
        clip: next.clip,
        state: undefined,
        loop: next.loop,
      },
      time,
    );
  }
}

function playhead(id: string): number {
  const graph = graphOf(id)?.posing;
  const model = AssetLoader.getAssetData<'gltf'>(`wuwa_${id}`);
  return (graph && model && graph.current(clipSourceOf(model))?.time) ?? 0;
}

// The loader reports every received chunk; the workbench needs at most one update per frame
const receivedProgress = new Map<string, AssetLoadProgress>();
let progressFrame = 0;

function reportProgress(id: string, progress: AssetLoadProgress): void {
  receivedProgress.set(id, progress);
  if (progressFrame) return;
  progressFrame = requestAnimationFrame(() => {
    progressFrame = 0;
    wuwaStage.setState({ progress: Object.fromEntries(receivedProgress) });
  });
}

function swapRow(preset: WuwaPreset, swap: WuwaMaterialSwap): WuwaSwapRow {
  const targets = Object.values(swap.slots);
  return {
    controller: swap.controller,
    apply: swap.apply,
    dataType: swap.dataType,
    time: swap.time,
    keep: swap.keep,
    slots: targets.length,
    skipped: wuwaSwappedPreset(preset, swap).skipped.length,
  };
}

function setSwaps(id: string, change: Partial<Pick<WuwaSwaps, 'active' | 'pending'>>): void {
  const swaps = wuwaStage.getState().swaps[id];
  if (!swaps) return;
  wuwaStage.setState({ swaps: { ...wuwaStage.getState().swaps, [id]: { ...swaps, ...change } } });
}

// The swap is the entity's: the model asset keeps its own materials, and the entity's render
// component draws the swap's in their place. The textures load before anything is replaced, so
// the character never draws half swapped; a later request wins over one still loading.
async function applySwap(id: string, controller: string): Promise<void> {
  const character = staged.get(id);
  if (!character) return;
  let next: WuwaSwapMaterials | undefined;
  if (controller !== '') {
    const swap = character.preset.materialSwaps?.find((entry) => entry.controller === controller);
    if (!swap) throw new Error(`[wuwa] ${id} has no material swap "${controller}"`);
    setSwaps(id, { pending: controller });
    try {
      next = await loadWuwaSwap({
        assetId: `wuwa_${id}`,
        preset: character.preset,
        swap,
        file: setFile,
        priority: 'high',
      });
    } catch (error) {
      if (wuwaStage.getState().swaps[id]?.pending === controller) setSwaps(id, { pending: '' });
      throw error;
    }
    if (staged.get(id) !== character || wuwaStage.getState().swaps[id]?.pending !== controller) {
      next.release();
      return;
    }
    for (const { slot, reason } of next.skipped) {
      console.warn(`[wuwa] ${id} ${controller}: ${slot} keeps its material (${reason})`);
    }
  }
  const render = character.entity.getComponent<MeshRenderComponent>(
    MeshRenderComponent.componentName,
  );
  for (const key of character.swap?.materials.keys() ?? []) render.replaceMaterial(key, undefined);
  character.swap?.release();
  character.swap = next;
  for (const [key, material] of next?.materials ?? []) render.replaceMaterial(key, material);
  setSwaps(id, { active: controller, pending: '' });
}

function setPartVisible(id: string, part: string, visible: boolean): void {
  const character = staged.get(id);
  const found = character?.parts.find((entry) => entry.id === part);
  if (!character || !found) throw new Error(`[wuwa] ${id} has no part "${part}"`);
  setWuwaPartVisible(
    character.entity.getComponent<MeshRenderComponent>(MeshRenderComponent.componentName),
    found,
    visible,
  );
  updatePartRow(id, part, { visible });
}

function updatePartRow(id: string, part: string, change: Partial<WuwaPartRow>): void {
  const rows = wuwaStage.getState().parts[id];
  if (!rows) return;
  wuwaStage.setState({
    parts: {
      ...wuwaStage.getState().parts,
      [id]: rows.map((row) => (row.id === part ? { ...row, ...change } : row)),
    },
  });
}

function updateAttachmentRow(id: string, attachment: string, change: Partial<WuwaAttachmentRow>) {
  const rows = wuwaStage.getState().attachments[id];
  if (!rows) return;
  wuwaStage.setState({
    attachments: {
      ...wuwaStage.getState().attachments,
      [id]: rows.map((row) => (row.id === attachment ? { ...row, ...change } : row)),
    },
  });
}

// Each attachment loads on its own: one that fails leaves the character and the others drawn
async function loadAttachments(
  world: World,
  id: string,
  character: StagedCharacter,
  model: AnimatedModel,
): Promise<void> {
  await Promise.all(
    (character.preset.attachments ?? []).map(async (attachment) => {
      try {
        const entity = await attachWuwaModel({
          world,
          host: character.entity,
          preset: character.preset,
          model,
          attachment,
          file: setFile,
        });
        // Taken off stage while it loaded: the carrier's removal did not reach it
        if (staged.get(id) !== character) {
          world.removeEntity(entity);
          return;
        }
        character.attachments.set(attachment.id, entity);
        const row = wuwaStage.getState().attachments[id]?.find((r) => r.id === attachment.id);
        entity.getComponent<MeshRenderComponent>(MeshRenderComponent.componentName).visible =
          row?.visible ?? true;
        updateAttachmentRow(id, attachment.id, { status: 'ready' });
      } catch (error) {
        console.error(`[wuwa] ${id}: attachment ${attachment.id} failed to load`, error);
        updateAttachmentRow(id, attachment.id, { status: 'failed' });
      }
    }),
  );
}

// An attachment still loading takes the choice when it is ready
function setAttachmentVisible(id: string, attachment: string, visible: boolean): void {
  const row = wuwaStage.getState().attachments[id]?.find((entry) => entry.id === attachment);
  if (!row) throw new Error(`[wuwa] ${id} carries no attachment "${attachment}"`);
  const entity = staged.get(id)?.attachments.get(attachment);
  if (entity) {
    entity.getComponent<MeshRenderComponent>(MeshRenderComponent.componentName).visible = visible;
  }
  updateAttachmentRow(id, attachment, { visible });
}
