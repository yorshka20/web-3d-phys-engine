import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { AnimGraphComponent } from '@ecs/components/rendering/AnimGraphComponent';
import { ActiveCameraTag } from '@ecs/components/rendering/camera/ActiveCameraTag';
import { Camera3DComponent } from '@ecs/components/rendering/camera/Camera3DComponent';
import { CameraControlComponent } from '@ecs/components/rendering/camera/CameraControlComponent';
import { Entity } from '@ecs/core/ecs/Entity';
import { World } from '@ecs/core/ecs/World';
import { extractLights } from '@ecs/systems/rendering/lightExtraction';
import { ultimateShowSettings } from '@ecs/systems/rendering/visibility';
import { AnimationClip } from '@animation/clip/types';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { GLTFModel } from '@renderer/assets/GltfModel';
import {
  hgrpRefreshPermutation,
  HGRPCharacterFlags,
  HGRPMaterialDescriptor,
} from '@renderer/material/hgrp/descriptor';
import {
  HGRP_SHADING_SCHEMA_VERSION,
  HGRP_TUNABLE_COLORS,
  HGRP_TUNABLE_FLOATS,
  hgrpMaterialTunables,
} from '@renderer/material/hgrp/gui';
import { assetRegistry } from '@renderer/webGPU/core/AssetRegistry';
import { bloomSettings } from '@renderer/webGPU/renderer/passes/BloomPass';
import { requestFrameHold } from '@renderer/webGPU/renderer/passes/DebugViewPass';
import { sharpenSettings } from '@renderer/webGPU/renderer/passes/SharpenPass';
import { taaSettings } from '@renderer/webGPU/renderer/passes/TAAPass';
import { tonemapSettings } from '@renderer/webGPU/renderer/passes/TonemapPass';
import { sceneEnvironment } from '@renderer/webGPU/renderer/sceneEnvironment';
import { HGRP_HDRIS, hgrpEnvironment, selectHGRPEnvironment } from '../../stages/hgrp/environment';
import { hgrpWeather } from '../../stages/hgrp/weather';
import { countSceneLights, sceneLights } from '@renderer/webGPU/renderer/sceneLights';
import {
  AntiAliasingMode,
  DEBUG_VIEW_MODES,
  HGRP_DEBUG_CHANNELS,
  HGRP_DEBUG_TERMS,
  HGRP_DEBUG_SLOT_NAMES,
  sceneSettings,
} from '@renderer/webGPU/renderer/sceneSettings';
import {
  applyAllHGRPPlacements,
  setHGRPStageScale,
  applyHGRPPlacement,
  ensureHGRPClip,
  HGRPClipSource,
  HGRPLoadProgress,
  hgrpLoadProgress,
  hgrpStage,
  HGRPStageCharacter,
  hasHGRPAvatar,
  isHGRPCharacterLoading,
  onHGRPLoadProgress,
  onHGRPStageChange,
  resetHGRPPlacement,
  setHGRPCharacterVisible,
  setHGRPWeapon,
  setHGRPMaxPotential,
  setHGRPWeaponRefined,
  setHGRPWeaponVisible,
  hgrpOnStage,
  hgrpCharacterName,
} from '../../stages/hgrp/characters';
import {
  focusedHGRPCharacter,
  focusHGRPCharacter,
  onHGRPFocusChange,
} from '../../stages/hgrp/focus';
import { applyFloorSettings, floorSettings } from '../../stages/backdrop';
import { HGRP_LIGHT_PAGES, hgrpLightRig, setHGRPLightPage } from '../../stages/hgrp/lightRig';
import {
  applyLookPreset,
  exportLook,
  HGRPLookPreset,
  importLook,
  lookPresets,
  onLookPresetsChange,
  removeLookPreset,
  saveLookPreset,
} from '../../stages/hgrp/lookPresets';
import {
  chooseHGRPClipState,
  hgrpClipStates,
  hgrpPlaybackLoops,
  hgrpPlayingNow,
  pickHGRPPlayingClip,
  playHGRPClip,
  setHGRPPlaying,
} from '../../stages/hgrp/animatorStates';
import type { HGRPPortrait } from '../../stages/hgrp/roster';
import { hgrpPlayingClip } from '../../stages/hgrp/vfx';
import {
  canControlHGRPCharacter,
  enterHGRPControl,
  exitHGRPControl,
  hgrpBodyTypes,
  hgrpNeedsBodyType,
  releaseHGRPCharacter,
  setHGRPFreeCamera,
  setHGRPTimeScale,
  setHGRPTimeStopped,
  hgrpFreeCamera,
  hgrpControlled,
  hgrpControlLoading,
  type HGRPControlLoad,
  hgrpSquad,
  onHGRPControlChange,
  onHGRPControlLoading,
  switchHGRPControl,
} from '../../stages/hgrp/control';
import { cameraViews } from '../camera/views';
import type { Text } from '../i18n/text';
import { keepEqual } from './keepEqual';
import { isUIHidden, onUIHiddenChange, setUIHidden } from '../visibility';

export type InspectorTabId = 'stage' | 'character' | 'camera' | 'scene';

export interface WorkbenchCharacter {
  assetId: string;
  // The character folder; `name` is what the game calls it (the folder where it names none)
  label: string;
  name: Text;
  portrait: HGRPPortrait | undefined;
  onStage: boolean;
  loading: boolean;
  focused: boolean;
  hasWeapons: boolean;
  weaponVisible: boolean;
}

export interface WorkbenchClip {
  name: string;
  folder: string;
  duration?: number;
  own: boolean;
  drivesBody: boolean;
  humanoid: boolean;
  // A humanoid clip on a character without an Avatar: only the secondary bones move
  bodyStill: boolean;
}

// Time is not part of it: the playhead moves every frame and has its own subscription
// (subscribePlayhead), so a playing clip re-renders the timeline, not the workbench
export interface WorkbenchPlayback {
  clip: string;
  // The Animator states that share the clip with different effects, and the one it plays as;
  // fewer than two leave nothing to choose
  states: string[];
  state: number;
  playing: boolean;
  loop: boolean;
  speed: number;
  duration: number;
}

// Control mode (stages/hgrp/control.ts) as the camera tab offers it for the subject
export interface WorkbenchControl {
  // The character under control and its locomotion set; undefined outside control mode
  controlled: { assetId: string; name: Text; bodyType: string } | undefined;
  // Whether the subject can be put under control, and the locomotion sets to choose from for
  // a subject whose battle data does not name its body type (empty when it does)
  available: boolean;
  bodyTypes: string[];
  // The squad in control mode, in the order its keys number it; empty outside control mode
  squad: {
    assetId: string;
    name: Text;
    portrait: HGRPPortrait | undefined;
    leader: boolean;
  }[];
  // Whether time is stopped (control mode only), and whether the camera has left the character
  // for the orbit camera meanwhile
  timeStopped: boolean;
  freeCamera: boolean;
  // Whether an ultimate's show keeps the squad in view (the game hides it with the level)
  ultimateShowsSquad: boolean;
  // How fast time runs against real time (control mode only)
  timeScale: number;
}

export interface WorkbenchLayoutState {
  topBarOpen: boolean;
  rosterOpen: boolean;
  transportOpen: boolean;
  inspectorOpen: boolean;
  inspectorTab: InspectorTabId;
}

export interface HGRPShadingState {
  schemaVersion: number;
  materials: Record<
    string,
    {
      floats: Record<string, number>;
      colors: Record<string, number[]>;
    }
  >;
}

const LAYOUT_STORAGE_KEY = 'hgrp-workbench-layout-v2';

function readLayoutMemory(): WorkbenchLayoutState {
  const defaults: WorkbenchLayoutState = {
    topBarOpen: true,
    rosterOpen: true,
    transportOpen: true,
    inspectorOpen: false,
    inspectorTab: 'stage',
  };
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<WorkbenchLayoutState>;
    return {
      topBarOpen: typeof parsed.topBarOpen === 'boolean' ? parsed.topBarOpen : defaults.topBarOpen,
      rosterOpen: typeof parsed.rosterOpen === 'boolean' ? parsed.rosterOpen : defaults.rosterOpen,
      transportOpen:
        typeof parsed.transportOpen === 'boolean' ? parsed.transportOpen : defaults.transportOpen,
      inspectorOpen:
        typeof parsed.inspectorOpen === 'boolean' ? parsed.inspectorOpen : defaults.inspectorOpen,
      inspectorTab:
        parsed.inspectorTab === 'stage' ||
        parsed.inspectorTab === 'character' ||
        parsed.inspectorTab === 'camera' ||
        parsed.inspectorTab === 'scene'
          ? parsed.inspectorTab
          : defaults.inspectorTab,
    };
  } catch {
    return defaults;
  }
}

function writeLayoutMemory(layout: WorkbenchLayoutState): void {
  try {
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // storage unavailable: arrangement persists for the session
  }
}

// The workbench as React sees it: a projection of the stage modules (the source of truth) plus
// the state the UI owns itself (layout, dialogs, load toasts). Components select the slice they
// show; `patch` keeps every unchanged slice's identity, so a change re-renders only the
// components whose slice it changed.
export interface WorkbenchState {
  characters: WorkbenchCharacter[];
  subjectId: string | undefined;
  // The subject's folder (file names) and its name (what the UI shows); undefined without one
  subjectLabel: string;
  subjectName: Text | undefined;
  clips: WorkbenchClip[];
  playback: WorkbenchPlayback;
  control: WorkbenchControl;
  looks: HGRPLookPreset[];
  activeLookId: string;
  cameraLocked: boolean;
  hidden: boolean;
  shortcutsOpen: boolean;
  aboutOpen: boolean;
  layout: WorkbenchLayoutState;
  loads: WorkbenchLoad[];
  // What entering control mode is loading, per squad member; undefined when it loads nothing
  controlLoad: readonly HGRPControlLoad[] | undefined;
  // Counts saved, reset and imported material overrides: the descriptors they edit are not
  // part of the projection
  materialEdits: number;
}

export interface WorkbenchLoad {
  assetId: string;
  name: Text;
  progress: HGRPLoadProgress;
}

const presetBaselines = new Map<string, HGRPShadingState>();

let connectedWorld: World | undefined;
// The About notice opens by itself until a visitor has closed it once (NOTICE_STORAGE_KEY); with
// storage unavailable it opens on every visit, which errs on the side of showing the disclaimer
const NOTICE_STORAGE_KEY = 'hgrp.notice-acknowledged.v1';

const NO_PLAYBACK: WorkbenchPlayback = {
  clip: '',
  states: [],
  state: 0,
  playing: false,
  loop: true,
  speed: 1,
  duration: 0,
};

// Empty until connectHGRPWorkbench reads the stage: nothing is read at import time, when the
// stage modules may not have been evaluated yet
const workbench = createStore<WorkbenchState>()(() => ({
  characters: [],
  subjectId: undefined,
  subjectLabel: '',
  subjectName: undefined,
  clips: [],
  playback: NO_PLAYBACK,
  control: {
    controlled: undefined,
    available: false,
    bodyTypes: [],
    squad: [],
    timeStopped: false,
    freeCamera: false,
    ultimateShowsSquad: false,
    timeScale: 1,
  },
  looks: [],
  activeLookId: 'studio',
  cameraLocked: false,
  hidden: false,
  shortcutsOpen: false,
  aboutOpen: false,
  layout: readLayoutMemory(),
  loads: [],
  controlLoad: undefined,
  materialEdits: 0,
}));

/** Subscribes a component to one slice of the workbench; it re-renders when that slice changes. */
export function useWorkbench<T>(selector: (state: WorkbenchState) => T): T {
  return useStore(workbench, selector);
}

export function getWorkbenchState(): WorkbenchState {
  return workbench.getState();
}

function patch(next: Partial<WorkbenchState>): void {
  const current = workbench.getState();
  const changed: Partial<WorkbenchState> = {};
  let any = false;
  for (const key of Object.keys(next) as (keyof WorkbenchState)[]) {
    const value = keepEqual(current[key], next[key]);
    if (value !== current[key]) {
      (changed as Record<string, unknown>)[key] = value;
      any = true;
    }
  }
  if (any) workbench.setState(changed);
}

export function getWorkbenchWorld(): World | undefined {
  return connectedWorld;
}

export function subjectHGRPCharacter(): HGRPStageCharacter | undefined {
  return focusedHGRPCharacter() ?? hgrpStage.characters.find(hgrpOnStage);
}

function playbackOf(character: HGRPStageCharacter | undefined): AnimGraphComponent | undefined {
  return character?.entity?.tryGetComponent(AnimGraphComponent);
}

export function animationClipsOf(assetId: string): AnimationClip[] {
  const model = assetRegistry.getAssetDescriptor<'gltf'>(assetId)?.rawData as GLTFModel | undefined;
  return model?.animations ?? [];
}

function clipFolderLabel(clip: HGRPClipSource): string {
  if (clip.own) return 'own';
  const slash = clip.name.lastIndexOf('/');
  return slash >= 0 ? clip.name.slice(0, slash) : 'shared';
}

function readPlayback(): WorkbenchPlayback {
  const subject = subjectHGRPCharacter();
  const playback = playbackOf(subject);
  if (!subject || !playback) {
    return NO_PLAYBACK;
  }
  const playing = hgrpPlayingNow(subject);
  const clip = playing?.clip.name ?? '';
  const duration =
    subject.source.clips.find((entry) => entry.name === clip)?.duration ??
    playing?.clip.duration ??
    0;
  const { names, chosen, distinct } = hgrpClipStates(subject, clip);
  return {
    clip,
    states: distinct ? names : [],
    state: chosen,
    playing: playback.playing,
    loop: hgrpPlaybackLoops(subject),
    speed: playback.speed,
    duration,
  };
}

function readControl(subject: HGRPStageCharacter | undefined): WorkbenchControl {
  const controlled = hgrpControlled();
  return {
    controlled: controlled && {
      assetId: controlled.character.assetId,
      name: hgrpCharacterName(controlled.character),
      bodyType: controlled.bodyType,
    },
    available: subject !== undefined && canControlHGRPCharacter(subject),
    bodyTypes: subject && hgrpNeedsBodyType(subject) ? hgrpBodyTypes(subject) : [],
    squad: readSquad(),
    timeStopped: connectedWorld?.isTimeStopped() ?? false,
    freeCamera: hgrpFreeCamera(),
    ultimateShowsSquad: ultimateShowSettings.showSquad,
    timeScale: connectedWorld?.getTimeScale() ?? 1,
  };
}

function readSquad(): WorkbenchControl['squad'] {
  const squad = hgrpSquad();
  if (!squad) return [];
  return squad.members.map((member, index) => ({
    assetId: member.assetId,
    name: hgrpCharacterName(member),
    portrait: member.identity?.portrait,
    leader: index === squad.leader,
  }));
}

type StageProjection = Pick<
  WorkbenchState,
  'characters' | 'subjectId' | 'subjectLabel' | 'subjectName' | 'clips' | 'playback' | 'control'
>;

function readStage(): StageProjection {
  const focused = focusedHGRPCharacter();
  const subject = subjectHGRPCharacter();
  return {
    characters: hgrpStage.characters.map((character) => ({
      assetId: character.assetId,
      label: character.label,
      name: hgrpCharacterName(character),
      portrait: character.identity?.portrait,
      onStage: hgrpOnStage(character),
      loading: isHGRPCharacterLoading(character),
      focused: character === focused,
      hasWeapons: character.weapon !== undefined,
      weaponVisible: character.weaponVisible,
    })),
    subjectId: subject?.assetId,
    subjectLabel: subject?.label ?? '',
    subjectName: subject && hgrpCharacterName(subject),
    clips: subject
      ? subject.source.clips.map((clip) => ({
          name: clip.name,
          folder: clipFolderLabel(clip),
          duration: clip.duration,
          own: clip.own,
          drivesBody: clip.drivesBody,
          humanoid: clip.humanoid,
          bodyStill: clip.humanoid && !hasHGRPAvatar(subject),
        }))
      : [],
    playback: readPlayback(),
    control: readControl(subject),
  };
}

// Re-reads what the stage modules own; called after anything that changed it
function refreshStage(): void {
  patch(readStage());
}

function refreshLooks(): void {
  patch({ looks: lookPresets() });
}

export function connectHGRPWorkbench(world: World): () => void {
  connectedWorld = world;
  patch({
    ...readStage(),
    looks: lookPresets(),
    cameraLocked: cameraViews().isLocked(),
    hidden: isUIHidden(),
    layout: readLayoutMemory(),
    aboutOpen: !noticeAcknowledged(),
    controlLoad: hgrpControlLoading(),
  });

  const unsubs = [
    onHGRPStageChange(refreshStage),
    onHGRPFocusChange(refreshStage),
    onHGRPControlChange(refreshStage),
    onLookPresetsChange(refreshLooks),
    onUIHiddenChange(() => patch({ hidden: isUIHidden() })),
    cameraViews().onChange(() => patch({ cameraLocked: cameraViews().isLocked() })),
    onHGRPLoadProgress(scheduleLoadRefresh),
    onHGRPControlLoading(scheduleControlLoadRefresh),
  ];

  return () => {
    for (const off of unsubs) off();
    cancelAnimationFrame(loadFrame);
    cancelAnimationFrame(controlLoadFrame);
    loadFrame = 0;
    controlLoadFrame = 0;
    connectedWorld = undefined;
  };
}

// ---- Load progress ----

let loadFrame = 0;

// The stage reports every received chunk; the display needs at most one update per frame
function scheduleLoadRefresh(): void {
  if (loadFrame) return;
  loadFrame = requestAnimationFrame(() => {
    loadFrame = 0;
    patch({
      loads: hgrpStage.characters.flatMap((character) => {
        const progress = hgrpLoadProgress(character.assetId);
        return progress
          ? [{ assetId: character.assetId, name: hgrpCharacterName(character), progress }]
          : [];
      }),
    });
  });
}

// ---- Control mode load ----

let controlLoadFrame = 0;

// Every clip and effect that arrives reports; the display needs at most one update per frame
function scheduleControlLoadRefresh(): void {
  if (controlLoadFrame) return;
  controlLoadFrame = requestAnimationFrame(() => {
    controlLoadFrame = 0;
    patch({ controlLoad: hgrpControlLoading() });
  });
}

// ---- Playhead ----

const playheadListeners = new Set<() => void>();
let playheadTime = 0;
let playheadFrame = 0;

function readPlayheadTime(): number {
  const subject = subjectHGRPCharacter();
  return (subject && hgrpPlayingNow(subject)?.time) ?? 0;
}

// The animation system owns the clock; this samples it once per frame while something
// displays it, and wakes subscribers only when it moved. The same sample notices state the
// system changed on its own (a one-shot clip stopping at its end, an entrance handing over to
// its idle), which no action reports.
function samplePlayhead(): void {
  playheadFrame = requestAnimationFrame(samplePlayhead);
  const time = readPlayheadTime();
  if (time !== playheadTime) {
    playheadTime = time;
    for (const listener of playheadListeners) listener();
  }
  patch({ playback: readPlayback() });
}

export function subscribePlayhead(listener: () => void): () => void {
  playheadListeners.add(listener);
  if (playheadListeners.size === 1) {
    playheadTime = readPlayheadTime();
    playheadFrame = requestAnimationFrame(samplePlayhead);
  }
  return () => {
    playheadListeners.delete(listener);
    if (playheadListeners.size === 0) cancelAnimationFrame(playheadFrame);
  };
}

export function getPlayheadTime(): number {
  return playheadTime;
}

export function notifyInspectorChange(): void {
  refreshStage();
}

// ---- Layout actions ----

function setLayout(change: Partial<WorkbenchLayoutState>): void {
  const layout = { ...workbench.getState().layout, ...change };
  writeLayoutMemory(layout);
  patch({ layout });
}

export function setTopBarOpen(open: boolean): void {
  setLayout({ topBarOpen: open });
}

export function setRosterOpen(open: boolean): void {
  setLayout({ rosterOpen: open });
}

export function setTransportOpen(open: boolean): void {
  setLayout({ transportOpen: open });
}

export function setInspectorOpen(open: boolean): void {
  setLayout({ inspectorOpen: open });
}

export function collapseAllPanels(): void {
  setLayout({ topBarOpen: false, rosterOpen: false, transportOpen: false, inspectorOpen: false });
}

function noticeAcknowledged(): boolean {
  try {
    return localStorage.getItem(NOTICE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

// `remember: false` closes the notice for this page only: an automated capture hides it
// without acknowledging it for the visitor
export function setAboutOpen(
  open: boolean,
  { remember = true }: { remember?: boolean } = {},
): void {
  if (!open && remember) {
    try {
      localStorage.setItem(NOTICE_STORAGE_KEY, '1');
    } catch {
      // storage unavailable: the notice shows again next visit
    }
  }
  patch({ aboutOpen: open });
}

export function setShortcutsOpen(open: boolean): void {
  patch({ shortcutsOpen: open });
}

export function toggleShortcuts(): void {
  setShortcutsOpen(!workbench.getState().shortcutsOpen);
}

export function toggleInspector(): void {
  setInspectorOpen(!workbench.getState().layout.inspectorOpen);
}

export function setInspectorTab(tab: InspectorTabId): void {
  setLayout({ inspectorOpen: true, inspectorTab: tab });
}

// ---- Showcase & Character actions ----

async function putOnStage(character: HGRPStageCharacter): Promise<boolean> {
  if (!connectedWorld) return false;
  try {
    await setHGRPCharacterVisible(connectedWorld, character, true);
    return true;
  } catch (error) {
    console.error(`[hgrp-ui] ${character.label} failed to load:`, error);
    return false;
  }
}

export async function showCharacter(assetId: string): Promise<void> {
  const character = hgrpStage.characters.find((entry) => entry.assetId === assetId);
  if (!character) return;
  if (!hgrpOnStage(character) && !(await putOnStage(character))) return;
  focusHGRPCharacter(assetId);
}

export async function toggleCharacterOnStage(assetId: string, visible: boolean): Promise<void> {
  const character = hgrpStage.characters.find((entry) => entry.assetId === assetId);
  if (!character || !connectedWorld) return;
  // A character switched on takes the frame from the home angles, wherever the camera was
  // turned, so it is never added off screen or seen from behind
  if (visible) {
    if (await putOnStage(character)) {
      focusHGRPCharacter(assetId, false);
      cameraViews().focus({ resetAngles: true });
    }
    return;
  }
  if (focusedHGRPCharacter() === character) {
    focusHGRPCharacter(undefined, false);
  }
  releaseControlOf(character);
  await setHGRPCharacterVisible(connectedWorld, character, false);
}

export function toggleCharacterWeapon(assetId: string): void {
  const character = hgrpStage.characters.find((entry) => entry.assetId === assetId);
  if (!character) return;
  setHGRPWeaponVisible(character, !character.weaponVisible);
  refreshStage();
}

// Mount another weapon of the character's slot type
export async function selectCharacterWeapon(
  character: HGRPStageCharacter,
  weaponId: string,
): Promise<void> {
  if (!connectedWorld) return;
  try {
    await setHGRPWeapon(connectedWorld, character, weaponId);
  } catch (error) {
    console.warn(`[hgrp] ${character.label}: weapon ${weaponId} not mounted`, error);
  }
  refreshStage();
}

// Show the character's weapon in its max-refinement variant, or back in its base one
export async function setCharacterWeaponRefined(
  character: HGRPStageCharacter,
  refined: boolean,
): Promise<void> {
  if (!connectedWorld) return;
  try {
    await setHGRPWeaponRefined(connectedWorld, character, refined);
  } catch (error) {
    console.warn(`[hgrp] ${character.label}: weapon refinement not switched`, error);
  }
  refreshStage();
}

// Unlock or lock the character's max potential (its CharacterNPR_VFX layer and potential effects)
export async function setCharacterMaxPotential(
  character: HGRPStageCharacter,
  on: boolean,
): Promise<void> {
  if (!connectedWorld) return;
  await setHGRPMaxPotential(connectedWorld, character, on);
  refreshStage();
}

export async function selectClipForCharacter(
  character: HGRPStageCharacter,
  name: string,
): Promise<void> {
  if (!playbackOf(character)) return;
  try {
    await ensureHGRPClip(character, name);
    releaseControlOf(character);
    playHGRPClip(character, name);
    setHGRPPlaying(character, true);
    refreshStage();
  } catch (error) {
    console.error(error);
  }
}

export async function selectSubjectClip(name: string): Promise<void> {
  const subject = subjectHGRPCharacter();
  if (!subject) return;
  await selectClipForCharacter(subject, name);
}

/** Plays the subject's clip as the n-th of the states that share it. */
export function selectClipState(index: number): void {
  const subject = subjectHGRPCharacter();
  if (!subject) return;
  releaseControlOf(subject);
  chooseHGRPClipState(subject, hgrpPlayingClip(subject), index);
  refreshStage();
}

// ---- Control mode ----

// Control mode plays the character's locomotion: whatever gives it another graph ends it first
function releaseControlOf(character: HGRPStageCharacter): void {
  if (connectedWorld) releaseHGRPCharacter(connectedWorld, character);
}

/**
 * Puts the subject under the player's control, moving with its body type's locomotion set;
 * `bodyType` for a subject without battle data.
 */
export async function enterControl(bodyType?: string): Promise<void> {
  const subject = subjectHGRPCharacter();
  if (!subject || !connectedWorld) return;
  try {
    await enterHGRPControl(connectedWorld, subject, bodyType);
  } catch (error) {
    console.error(error);
  }
}

export function exitControl(): void {
  if (connectedWorld) exitHGRPControl(connectedWorld);
}

export function isControlling(): boolean {
  return hgrpControlled() !== undefined;
}

/** Stops or resumes time in control mode; the camera stays free. */
export function toggleTimeStop(): void {
  if (connectedWorld) setHGRPTimeStopped(connectedWorld, !connectedWorld.isTimeStopped());
}

/** The time scales control mode offers, slowest first. */
export const TIME_SCALES = [0.1, 0.25, 0.5, 1, 1.5, 2] as const;

/** Sets how fast time runs in control mode. */
export function setTimeScale(scale: number): void {
  if (connectedWorld) setHGRPTimeScale(connectedWorld, scale);
}

/** Moves the time scale `steps` entries along TIME_SCALES, stopping at either end. */
export function stepTimeScale(steps: number): void {
  if (!connectedWorld) return;
  const current = connectedWorld.getTimeScale();
  const index = TIME_SCALES.findIndex((scale) => scale >= current);
  const from = index < 0 ? TIME_SCALES.length - 1 : index;
  const to = Math.min(TIME_SCALES.length - 1, Math.max(0, from + steps));
  setHGRPTimeScale(connectedWorld, TIME_SCALES[to]);
}

export function isTimeStopped(): boolean {
  return isControlling() && (connectedWorld?.isTimeStopped() ?? false);
}

/** While time is stopped, frees the camera from the character or gives it back. */
export function toggleFreeCamera(): void {
  if (connectedWorld) setHGRPFreeCamera(connectedWorld, !hgrpFreeCamera());
}

/** Whether the squad's keys hand control: under the follow camera, not a freed one. */
export function isLeadingSquad(): boolean {
  return isControlling() && !hgrpFreeCamera();
}

/** Whether an ultimate's show keeps the caster's squad mates in view. */
export function setUltimateShowsSquad(shown: boolean): void {
  ultimateShowSettings.showSquad = shown;
  refreshStage();
}

/** Hands control to the squad's `index`th member, as numbered on the squad bar. */
export function switchControl(index: number): void {
  if (connectedWorld) switchHGRPControl(connectedWorld, index);
}

export function setPlaybackPlaying(playing: boolean, target?: HGRPStageCharacter): void {
  const character = target ?? subjectHGRPCharacter();
  if (character) setHGRPPlaying(character, playing);
  refreshStage();
}

export function setPlaybackLoop(loop: boolean, target?: HGRPStageCharacter): void {
  const character = target ?? subjectHGRPCharacter();
  if (!character) return;
  releaseControlOf(character);
  pickHGRPPlayingClip(character, loop);
  refreshStage();
}

export function setPlaybackSpeed(speed: number, target?: HGRPStageCharacter): void {
  const playback = playbackOf(target ?? subjectHGRPCharacter());
  if (playback) playback.speed = speed;
  refreshStage();
}

export function seekPlayback(time: number, target?: HGRPStageCharacter): void {
  playbackOf(target ?? subjectHGRPCharacter())?.graph?.seek(time);
}

export function selectLookPreset(id: string): void {
  if (applyLookPreset(id)) {
    patch({ activeLookId: id });
  }
}

export function saveCurrentLook(label: string): void {
  const saved = saveLookPreset(label);
  patch({ looks: lookPresets(), activeLookId: saved.id });
}

export function deleteSavedLook(id: string): void {
  const preset = lookPresets().find((entry) => entry.id === id);
  if (!preset || preset.builtin) return;
  removeLookPreset(id);
  applyLookPreset('studio');
  patch({ looks: lookPresets(), activeLookId: 'studio' });
}

export function exportCurrentLook(): void {
  const { activeLookId } = workbench.getState();
  const preset = lookPresets().find((entry) => entry.id === activeLookId);
  exportLook(preset?.label.en ?? 'look');
}

export function importLookFile(): void {
  importLook(() => {
    const all = lookPresets();
    const last = all[all.length - 1];
    patch({ looks: all, ...(last && { activeLookId: last.id }) });
  });
}

export function applyCameraView(id: string): void {
  cameraViews().preset(id);
}

export function frameCameraSubject(): void {
  cameraViews().focus();
}

export function faceCameraSubject(): void {
  cameraViews().face();
}

export function resetCameraView(): void {
  cameraViews().reset();
}

export function setCameraLocked(locked: boolean): void {
  cameraViews().setLocked(locked);
}

export function hideWorkbenchUI(): void {
  setUIHidden(true);
}

export function captureScreenshot(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-scene-surface]');
  if (!canvas) {
    console.warn('[hgrp-ui] no scene canvas to capture');
    return;
  }
  const snap = workbench.getState();
  const subject = snap.subjectLabel || 'stage';
  const clip = snap.playback.clip.replace(/[\\/]/g, '_') || 'bind-pose';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  canvas.toBlob((blob) => {
    if (!blob) {
      console.warn('[hgrp-ui] the canvas gave no image');
      return;
    }
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `hgrp-${subject}-${clip}-${stamp}.png`;
    anchor.click();
    URL.revokeObjectURL(url);
  }, 'image/png');
}

// ---- Stage & Post settings helpers ----

export function setStageGlobalScale(scale: number): void {
  setHGRPStageScale(scale);
  applyAllHGRPPlacements();
  refreshStage();
}

export function getStageDebugOptions() {
  return {
    slots: HGRP_DEBUG_SLOT_NAMES,
    channels: HGRP_DEBUG_CHANNELS,
    terms: HGRP_DEBUG_TERMS,
    views: DEBUG_VIEW_MODES,
    aaModes: ['off', 'fxaa', 'taa', 'taa+fxaa'] as AntiAliasingMode[],
    sceneSettings,
    sceneEnvironment,
    hgrpEnvironment,
    hdris: HGRP_HDRIS,
    selectHGRPEnvironment,
    bloomSettings,
    tonemapSettings,
    taaSettings,
    sharpenSettings,
    sceneLights,
    // The lights the rig would feed the shading now, under its current switches
    activeSceneLightCount: () =>
      countSceneLights(connectedWorld ? extractLights(connectedWorld) : []),
    hgrpLightRig,
    lightPages: HGRP_LIGHT_PAGES,
    setHGRPLightPage,
    floorSettings,
    applyFloorSettings,
    requestFrameHold,
    weather: () => (connectedWorld ? hgrpWeather(connectedWorld) : undefined),
  };
}

// ---- Per-character material calibration helpers ----

export function collectHGRPMaterials(assetId: string): HGRPMaterialDescriptor[] {
  const descriptor = assetRegistry.getAssetDescriptor<'gltf'>(assetId);
  const model = descriptor?.rawData as GLTFModel | undefined;
  if (!model) return [];
  const byKey = new Map<string, HGRPMaterialDescriptor>();
  for (const mesh of model.meshes) {
    for (const primitive of mesh.primitives) {
      const material = primitive.material;
      if (material && material.materialType === 'hgrp') {
        byKey.set(material.materialKey, material as HGRPMaterialDescriptor);
      }
    }
  }
  return Array.from(byKey.values()).sort((a, b) =>
    a.materialName < b.materialName ? -1 : a.materialName > b.materialName ? 1 : 0,
  );
}

export function snapshotMaterialState(materials: HGRPMaterialDescriptor[]): HGRPShadingState {
  const state: HGRPShadingState = { schemaVersion: HGRP_SHADING_SCHEMA_VERSION, materials: {} };
  for (const material of materials) {
    const floats: Record<string, number> = {};
    const colors: Record<string, number[]> = {};
    for (const def of HGRP_TUNABLE_FLOATS) {
      floats[def.key] = material.floats[def.key] ?? def.default;
    }
    for (const def of HGRP_TUNABLE_COLORS) {
      colors[def.key] = [...(material.colors[def.key] ?? def.default)];
    }
    state.materials[material.materialName] = { floats, colors };
  }
  return state;
}

export function applyMaterialState(
  materials: HGRPMaterialDescriptor[],
  state: HGRPShadingState,
): void {
  if (!state || typeof state !== 'object' || typeof state.materials !== 'object') {
    console.warn('[hgrp-ui] state has no materials object, skipped');
    return;
  }
  const byName = new Map(materials.map((m) => [m.materialName, m]));
  const floatKeys = new Set(HGRP_TUNABLE_FLOATS.map((def) => def.key));
  const colorKeys = new Set(HGRP_TUNABLE_COLORS.map((def) => def.key));
  for (const [materialName, override] of Object.entries(state.materials)) {
    const material = byName.get(materialName);
    if (!material) continue;
    for (const [key, value] of Object.entries(override.floats ?? {})) {
      if (!floatKeys.has(key) || typeof value !== 'number' || !Number.isFinite(value)) continue;
      material.floats[key] = value;
    }
    hgrpRefreshPermutation(material);
    for (const [key, value] of Object.entries(override.colors ?? {})) {
      if (!colorKeys.has(key) || !Array.isArray(value) || value.length !== 4) continue;
      material.colors[key] = [value[0], value[1], value[2], value[3]];
    }
  }
}

function countMaterialEdit(): void {
  patch({ materialEdits: workbench.getState().materialEdits + 1 });
}

export function ensureCharacterBaseline(
  character: HGRPStageCharacter,
  materials: HGRPMaterialDescriptor[],
): HGRPShadingState {
  const cached = presetBaselines.get(character.assetId);
  if (cached) return cached;
  const pristine = snapshotMaterialState(materials);
  presetBaselines.set(character.assetId, pristine);
  try {
    const stored = localStorage.getItem(`hgrp-shading-${character.assetId}`);
    if (stored) {
      applyMaterialState(materials, JSON.parse(stored) as HGRPShadingState);
    }
  } catch (error) {
    console.warn('[hgrp-ui] Ignoring unreadable localStorage state:', error);
  }
  return pristine;
}

export function hasMaterialOverrides(
  pristine: HGRPShadingState,
  materials: HGRPMaterialDescriptor[],
): boolean {
  const current = snapshotMaterialState(materials);
  for (const [materialName, before] of Object.entries(pristine.materials)) {
    const after = current.materials[materialName];
    if (!after) continue;
    for (const [key, value] of Object.entries(before.floats)) {
      if (after.floats[key] !== value) return true;
    }
    for (const [key, value] of Object.entries(before.colors)) {
      if (after.colors[key].some((c, i) => c !== value[i])) return true;
    }
  }
  return false;
}

export function saveCharacterOverrides(
  character: HGRPStageCharacter,
  materials: HGRPMaterialDescriptor[],
): void {
  try {
    localStorage.setItem(
      `hgrp-shading-${character.assetId}`,
      JSON.stringify(snapshotMaterialState(materials)),
    );
  } catch (error) {
    console.warn('[hgrp-ui] Failed to persist overrides:', error);
  }
  countMaterialEdit();
}

export function resetCharacterOverrides(
  character: HGRPStageCharacter,
  materials: HGRPMaterialDescriptor[],
  pristine: HGRPShadingState,
): void {
  try {
    localStorage.removeItem(`hgrp-shading-${character.assetId}`);
  } catch {
    // ignore storage errors
  }
  applyMaterialState(materials, pristine);
  countMaterialEdit();
}

export function exportCharacterOverrides(
  character: HGRPStageCharacter,
  materials: HGRPMaterialDescriptor[],
): void {
  const state = snapshotMaterialState(materials);
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${character.assetId}-shading.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function importCharacterOverrides(
  materials: HGRPMaterialDescriptor[],
  onApplied: () => void,
): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as HGRPShadingState;
      applyMaterialState(materials, parsed);
      onApplied();
      countMaterialEdit();
    } catch (error) {
      console.error('[hgrp-ui] Failed to import shading state:', error);
    }
  };
  input.click();
}

export function groupCharacterGatedLayers(
  materials: HGRPMaterialDescriptor[],
): [keyof HGRPCharacterFlags, HGRPMaterialDescriptor[]][] {
  const gated = new Map<keyof HGRPCharacterFlags, HGRPMaterialDescriptor[]>();
  for (const material of materials) {
    const flag = material.gate;
    if (!flag) continue;
    const group = gated.get(flag) ?? [];
    group.push(material);
    gated.set(flag, group);
  }
  return Array.from(gated.entries());
}

export function getActiveCameraComponents():
  | {
      entity: Entity;
      control: CameraControlComponent;
      camera: Camera3DComponent;
      transform: Transform3DComponent;
    }
  | undefined {
  if (!connectedWorld) return undefined;
  const entity = connectedWorld.getEntitiesWithComponents([ActiveCameraTag])[0] as
    | Entity
    | undefined;
  if (!entity) return undefined;
  const control = entity.getComponent<CameraControlComponent>(CameraControlComponent.componentName);
  const camera = entity.getComponent<Camera3DComponent>(Camera3DComponent.componentName);
  const transform = entity.getComponent<Transform3DComponent>(Transform3DComponent.componentName);
  if (!control || !camera || !transform) return undefined;
  return { entity, control, camera, transform };
}

export {
  applyHGRPPlacement,
  hgrpMaterialTunables,
  hgrpRefreshPermutation,
  hgrpStage,
  resetHGRPPlacement,
  setHGRPWeaponVisible,
};
