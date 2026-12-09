import { SequenceAudio } from '@ecs/audio/SequenceAudio';
import { SequenceComponent } from '@ecs/components/rendering/SequenceComponent';
import { SequenceRun } from '@animation/sequence/evaluate';
import {
  emptySequence,
  itemLength,
  readSequence,
  trackItems,
  writeSequence,
  type Sequence,
  type SequenceItem,
  type SequenceSource,
  type SequenceTrackKind,
} from '@animation/sequence/types';
import { createStore } from 'zustand/vanilla';
import type { HGRPStageCharacter } from '../../stages/hgrp/characters';
import { onHGRPControlChange } from '../../stages/hgrp/control';
import { frameSampleStore } from './frameSample';
import { motionFileId } from './motionFile';
import { getWorkbenchWorld, isControlling, subjectHGRPCharacter, workbench } from './store';

/** An item, by its track and its index there. */
export interface EditorItemRef {
  track: SequenceTrackKind;
  index: number;
}

/**
 * The editor mode: a timeline of cuts of local motion and music files played on the subject.
 * The sequence and the files outlive the mode; the binding to a character (its
 * SequenceComponent) exists only while the mode is open, and closing it is the one place that
 * takes it away. The audio player lives as long as the workbench (`connectEditor`).
 */
export interface EditorState {
  open: boolean;
  sequence: Sequence;
  // The files at hand, by source id; a source without one is missing until it is given again
  files: ReadonlyMap<string, File>;
  selected: EditorItemRef | undefined;
  playing: boolean;
  loop: boolean;
  // Timeline pixels per second
  zoom: number;
  busy: boolean;
  error: string;
  binding: { character: HGRPStageCharacter; run: SequenceRun } | undefined;
  audio: SequenceAudio | undefined;
}

const FIT_DEFAULTS = { softIk: 0.02, smoothing: 1 };
// The fade a file added after another gets
const CHAIN_BLEND = 0.5;

export const editor = createStore<EditorState>()(() => ({
  open: false,
  sequence: emptySequence(),
  files: new Map(),
  selected: undefined,
  playing: false,
  loop: true,
  zoom: 40,
  busy: false,
  error: '',
  binding: undefined,
  audio: undefined,
}));

/** The timeline's time, sampled each frame while shown. */
export const editorTime = frameSampleStore(() => editor.getState().binding?.run.time ?? 0);

const motionOf = (source: string) => source.slice(0, source.indexOf('#'));

function withItems(sequence: Sequence, kind: SequenceTrackKind, items: SequenceItem[]): Sequence {
  return {
    ...sequence,
    tracks: sequence.tracks.map((track) => (track.kind === kind ? { ...track, items } : track)),
  };
}

// A motion file bakes onto the body; anything else is taken for sound
const partOf = (file: File): SequenceTrackKind =>
  file.name.toLowerCase().endsWith('.vmd') ? 'body' : 'audio';

// Whether there is sound to play: then the music is the timeline's clock
function hasSound(state: EditorState): boolean {
  return trackItems(state.sequence, 'audio').some((item) => state.audio?.has(item.source));
}

// Plays the sound from where the timeline is, when it plays at all
function cueAudio(): void {
  const state = editor.getState();
  const { audio, binding } = state;
  if (!audio) return;
  if (state.playing && binding && hasSound(state)) {
    audio.play(state.sequence, binding.run.time, state.loop);
  } else {
    audio.stop();
  }
}

function report(error: unknown): void {
  editor.setState({ error: error instanceof Error ? error.message : String(error) });
}

async function busy<T>(work: () => Promise<T>): Promise<T | undefined> {
  editor.setState({ busy: true, error: '' });
  try {
    return await work();
  } catch (error) {
    report(error);
    return undefined;
  } finally {
    editor.setState({ busy: false });
  }
}

// Bakes the motion on the character unless baked with this fit already; its clip's length
async function bake(
  character: HGRPStageCharacter,
  source: Pick<SequenceSource, 'id' | 'fit'>,
  file: File,
): Promise<number> {
  const { attachHGRPMmdMotion } = await import('@hgrp/prefabs/mmdMotion');
  const fit = source.fit ?? FIT_DEFAULTS;
  return attachHGRPMmdMotion(character, await file.arrayBuffer(), motionOf(source.id), fit)
    .duration;
}

async function bakeAll(character: HGRPStageCharacter): Promise<void> {
  const { sequence, files } = editor.getState();
  for (const source of sequence.sources) {
    const file = files.get(source.id);
    if (file && source.part === 'body') await bake(character, source, file);
  }
}

function unbind(): void {
  const binding = editor.getState().binding;
  binding?.character.entity?.removeComponent(SequenceComponent.componentName);
  editor.setState({ binding: undefined });
}

async function bind(character: HGRPStageCharacter): Promise<void> {
  unbind();
  const world = getWorkbenchWorld();
  const entity = character.entity;
  if (!world || !entity) return;
  await bakeAll(character);
  const { hgrpMmdClipName } = await import('@hgrp/prefabs/mmdMotion');
  const state = editor.getState();
  const run = new SequenceRun(state.sequence, (id) => {
    const source = run.sequence.sources.find((candidate) => candidate.id === id);
    return source ? hgrpMmdClipName(motionOf(id), source.fit ?? FIT_DEFAULTS) : '';
  });
  run.loop = state.loop;
  run.clock = () => editor.getState().audio?.now();
  entity.addComponent(world.createComponent(SequenceComponent, { run, playing: state.playing }));
  editor.setState({ binding: { character, run } });
}

function componentOf(state: EditorState): SequenceComponent | undefined {
  return state.binding?.character.entity?.tryGetComponent(SequenceComponent);
}

/** Opens the editor on the subject; control mode, which plays the keys, ends it. */
export function openEditor(): Promise<void> {
  const subject = subjectHGRPCharacter();
  if (!subject || isControlling()) return Promise.resolve();
  editor.setState({ open: true });
  return busy(() => bind(subject)).then(() => undefined);
}

export function closeEditor(): void {
  unbind();
  editor.getState().audio?.stop();
  editor.setState({ open: false, playing: false });
}

/** Wires the editor to the stage: it follows the subject, and gives way to control mode. */
export function connectEditor(): () => void {
  editor.setState({ audio: new SequenceAudio() });
  const offControl = onHGRPControlChange(() => {
    if (isControlling() && editor.getState().open) closeEditor();
  });
  const offSubject = workbench.subscribe((state, previous) => {
    if (state.subjectId === previous.subjectId || !editor.getState().open) return;
    const subject = subjectHGRPCharacter();
    if (subject) void busy(() => bind(subject));
    else unbind();
  });
  // The run reads the sequence it was given: an edit hands it the new one, and the sound is
  // cued again for it
  const offSequence = editor.subscribe((state, previous) => {
    if (!state.binding || state.sequence === previous.sequence) return;
    state.binding.run.sequence = state.sequence;
    if (state.audio?.playing) cueAudio();
  });
  return () => {
    closeEditor();
    offControl();
    offSubject();
    offSequence();
    editor.getState().audio?.dispose();
    editor.setState({ audio: undefined });
  };
}

// The item a new cut of `source` becomes: at the end of its track, a motion fading in over the
// one before it
function appended(sequence: Sequence, source: SequenceSource): SequenceItem {
  const items = trackItems(sequence, source.part);
  const end = items.reduce((last, item) => Math.max(last, item.start + itemLength(item)), 0);
  return {
    source: source.id,
    start: end,
    in: 0,
    out: source.duration,
    ...(source.part === 'body' && items.length > 0 ? { blendIn: CHAIN_BLEND } : {}),
  };
}

function append(sequence: Sequence, source: SequenceSource): Partial<EditorState> {
  const items = trackItems(sequence, source.part);
  return {
    sequence: withItems(sequence, source.part, [...items, appended(sequence, source)]),
    selected: { track: source.part, index: items.length },
  };
}

// Makes a file's part ready to play (the motion baked on the bound character, the sound
// decoded); its length
async function prepare(source: Pick<SequenceSource, 'id' | 'fit' | 'part'>, file: File) {
  const { binding, audio } = editor.getState();
  if (source.part === 'audio') {
    if (!audio) throw new Error('no audio output');
    return audio.load(source.id, await file.arrayBuffer());
  }
  if (!binding) throw new Error('no character to bake on');
  return bake(binding.character, source, file);
}

/**
 * Adds local files — motions (.vmd) and music: each new one becomes a source and an item at
 * the end of its track; a file a saved sequence names is matched by its content and fills that
 * source in.
 */
export function addFiles(list: Iterable<File>): Promise<void> {
  return busy(async () => {
    for (const file of list) {
      const part = partOf(file);
      const id = `${await motionFileId(await file.arrayBuffer())}#${part}`;
      const known = editor.getState().sequence.sources.find((source) => source.id === id);
      const source: SequenceSource = known ?? {
        id,
        file: file.name,
        part,
        duration: 0,
        ...(part === 'body' ? { fit: FIT_DEFAULTS } : {}),
      };
      const duration = await prepare(source, file);
      const state = editor.getState();
      const files = new Map(state.files).set(id, file);
      if (known) {
        editor.setState({ files });
        continue;
      }
      const added = { ...source, duration };
      const sequence = { ...state.sequence, sources: [...state.sequence.sources, added] };
      editor.setState({ files, ...append(sequence, added) });
    }
    cueAudio();
  });
}

/** Places another cut of a source at the end of its track. */
export function appendSource(id: string): void {
  const { sequence } = editor.getState();
  const source = sequence.sources.find((candidate) => candidate.id === id);
  if (source) editor.setState(append(sequence, source));
}

export function updateItem(ref: EditorItemRef, patch: Partial<SequenceItem>): void {
  const { sequence } = editor.getState();
  const items = trackItems(sequence, ref.track).slice();
  if (!items[ref.index]) return;
  items[ref.index] = { ...items[ref.index], ...patch };
  editor.setState({ sequence: withItems(sequence, ref.track, items) });
}

export function removeItem(ref: EditorItemRef): void {
  const { sequence } = editor.getState();
  const items = trackItems(sequence, ref.track).filter((_, i) => i !== ref.index);
  editor.setState({ sequence: withItems(sequence, ref.track, items), selected: undefined });
}

export function selectItem(ref: EditorItemRef | undefined): void {
  editor.setState({ selected: ref });
}

/** Changes how a source is fitted to the character, baking it again. */
export function setSourceFit(
  id: string,
  fit: Partial<NonNullable<SequenceSource['fit']>>,
): Promise<void> {
  return busy(async () => {
    const { sequence, files, binding } = editor.getState();
    const source = sequence.sources.find((candidate) => candidate.id === id);
    const file = files.get(id);
    if (!source) return;
    const next = { ...source, fit: { ...FIT_DEFAULTS, ...source.fit, ...fit } };
    if (binding && file) await bake(binding.character, next, file);
    const current = editor.getState().sequence;
    editor.setState({
      sequence: {
        ...current,
        sources: current.sources.map((candidate) => (candidate.id === id ? next : candidate)),
      },
    });
  });
}

export function setEditorPlaying(playing: boolean): void {
  const state = editor.getState();
  const component = componentOf(state);
  if (component) component.playing = playing;
  editor.setState({ playing });
  cueAudio();
}

export function setEditorLoop(loop: boolean): void {
  const binding = editor.getState().binding;
  if (binding) binding.run.loop = loop;
  editor.setState({ loop });
  if (editor.getState().audio?.playing) cueAudio();
}

export function seekEditor(time: number): void {
  const state = editor.getState();
  state.binding?.run.seek(time);
  if (state.audio?.playing) cueAudio();
}

export function setEditorZoom(zoom: number): void {
  editor.setState({ zoom: Math.min(Math.max(zoom, 5), 400) });
}

/** Downloads the sequence as JSON: its sources by name and content hash, none of their data. */
export function saveSequence(): void {
  const { sequence } = editor.getState();
  const url = URL.createObjectURL(
    new Blob([writeSequence(sequence)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `${sequence.name}.sequence.json`;
  link.click();
  URL.revokeObjectURL(url);
}

/** Opens a saved sequence; its motions whose files are at hand are baked again. */
export function openSequence(file: File): Promise<void> {
  return busy(async () => {
    const sequence = readSequence(await file.text());
    editor.setState({ sequence, selected: undefined });
    const character = editor.getState().binding?.character;
    if (character) await bakeAll(character);
    editor.getState().binding?.run.seek(0);
    cueAudio();
  });
}
