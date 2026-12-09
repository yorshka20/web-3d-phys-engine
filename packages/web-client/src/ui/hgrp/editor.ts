import { SequenceComponent } from '@ecs/components/rendering/SequenceComponent';
import { SequenceRun } from '@animation/sequence/evaluate';
import {
  emptySequence,
  readSequence,
  sequenceDuration,
  writeSequence,
  type Sequence,
  type SequenceItem,
  type SequenceSource,
} from '@animation/sequence/types';
import { createStore } from 'zustand/vanilla';
import type { HGRPStageCharacter } from '../../stages/hgrp/characters';
import { onHGRPControlChange } from '../../stages/hgrp/control';
import { frameSampleStore } from './frameSample';
import { motionFileId } from './motionFile';
import { getWorkbenchWorld, isControlling, subjectHGRPCharacter, workbench } from './store';

/**
 * The editor mode: a timeline of cuts of local motion files played on the subject. The sequence
 * and the files outlive the mode; the binding to a character (its SequenceComponent) exists
 * only while the mode is open, and closing it is the one place that takes it away.
 */
export interface EditorState {
  open: boolean;
  sequence: Sequence;
  // The files at hand, by source id; a source without one is missing until it is given again
  files: ReadonlyMap<string, File>;
  // Index into the body track's items
  selected: number | undefined;
  playing: boolean;
  loop: boolean;
  // Timeline pixels per second
  zoom: number;
  busy: boolean;
  error: string;
  binding: { character: HGRPStageCharacter; run: SequenceRun } | undefined;
}

const FIT_DEFAULTS: SequenceSource['fit'] = { softIk: 0.02, smoothing: 1 };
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
}));

/** The timeline's time, sampled each frame while shown. */
export const editorTime = frameSampleStore(() => editor.getState().binding?.run.time ?? 0);

const motionOf = (source: string) => source.slice(0, source.indexOf('#'));

function bodyItems(sequence: Sequence): SequenceItem[] {
  return sequence.tracks.find((track) => track.kind === 'body')?.items ?? [];
}

function withItems(sequence: Sequence, items: SequenceItem[]): Sequence {
  return {
    ...sequence,
    tracks: sequence.tracks.map((track) => (track.kind === 'body' ? { ...track, items } : track)),
  };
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

// Bakes the source on the character unless baked with this fit already; its clip's length
async function bake(
  character: HGRPStageCharacter,
  source: Pick<SequenceSource, 'id' | 'fit'>,
  file: File,
): Promise<number> {
  const { attachHGRPMmdMotion } = await import('@hgrp/prefabs/mmdMotion');
  return attachHGRPMmdMotion(character, await file.arrayBuffer(), motionOf(source.id), source.fit)
    .duration;
}

async function bakeAll(character: HGRPStageCharacter): Promise<void> {
  const { sequence, files } = editor.getState();
  for (const source of sequence.sources) {
    const file = files.get(source.id);
    if (file) await bake(character, source, file);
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
    return source ? hgrpMmdClipName(motionOf(id), source.fit) : '';
  });
  run.loop = state.loop;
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
  editor.setState({ open: false, playing: false });
}

/** Wires the editor to the stage: it follows the subject, and gives way to control mode. */
export function connectEditor(): () => void {
  const offControl = onHGRPControlChange(() => {
    if (isControlling() && editor.getState().open) closeEditor();
  });
  const offSubject = workbench.subscribe((state, previous) => {
    if (state.subjectId === previous.subjectId || !editor.getState().open) return;
    const subject = subjectHGRPCharacter();
    if (subject) void busy(() => bind(subject));
    else unbind();
  });
  // The run reads the sequence it was given: an edit hands it the new one
  const offSequence = editor.subscribe((state, previous) => {
    if (state.binding && state.sequence !== previous.sequence)
      state.binding.run.sequence = state.sequence;
  });
  return () => {
    closeEditor();
    offControl();
    offSubject();
    offSequence();
  };
}

/**
 * Adds local motion files: each new one becomes a source and an item at the end of the body
 * track; a file a saved sequence names is matched by its content and fills that source in.
 */
export function addMotionFiles(list: Iterable<File>): Promise<void> {
  return busy(async () => {
    for (const file of list) {
      const id = `${await motionFileId(await file.arrayBuffer())}#body`;
      const state = editor.getState();
      const files = new Map(state.files).set(id, file);
      const known = state.sequence.sources.find((source) => source.id === id);
      const character = state.binding?.character;
      if (known) {
        if (character) await bake(character, known, file);
        editor.setState({ files });
        continue;
      }
      if (!character) throw new Error('no character to bake on');
      const source: SequenceSource = {
        id,
        file: file.name,
        part: 'body',
        duration: 0,
        fit: FIT_DEFAULTS,
      };
      source.duration = await bake(character, source, file);
      const sequence = editor.getState().sequence;
      const items = bodyItems(sequence);
      const item: SequenceItem = {
        source: id,
        start: sequenceDuration(sequence),
        in: 0,
        out: source.duration,
        blendIn: items.length > 0 ? CHAIN_BLEND : 0,
      };
      editor.setState({
        files,
        sequence: {
          ...withItems(sequence, [...items, item]),
          sources: [...sequence.sources, source],
        },
        selected: items.length,
      });
    }
  });
}

/** Places another cut of a source at the end of the body track. */
export function appendSource(id: string): void {
  const { sequence } = editor.getState();
  const source = sequence.sources.find((candidate) => candidate.id === id);
  if (!source) return;
  const items = bodyItems(sequence);
  const item: SequenceItem = {
    source: id,
    start: sequenceDuration(sequence),
    in: 0,
    out: source.duration,
    blendIn: items.length > 0 ? CHAIN_BLEND : 0,
  };
  editor.setState({ sequence: withItems(sequence, [...items, item]), selected: items.length });
}

export function updateItem(index: number, patch: Partial<SequenceItem>): void {
  const { sequence } = editor.getState();
  const items = bodyItems(sequence).slice();
  if (!items[index]) return;
  items[index] = { ...items[index], ...patch };
  editor.setState({ sequence: withItems(sequence, items) });
}

export function removeItem(index: number): void {
  const { sequence } = editor.getState();
  editor.setState({
    sequence: withItems(
      sequence,
      bodyItems(sequence).filter((_, i) => i !== index),
    ),
    selected: undefined,
  });
}

export function selectItem(index: number | undefined): void {
  editor.setState({ selected: index });
}

/** Changes how a source is fitted to the character, baking it again. */
export function setSourceFit(id: string, fit: Partial<SequenceSource['fit']>): Promise<void> {
  return busy(async () => {
    const { sequence, files, binding } = editor.getState();
    const source = sequence.sources.find((candidate) => candidate.id === id);
    const file = files.get(id);
    if (!source) return;
    const next = { ...source, fit: { ...source.fit, ...fit } };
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
}

export function setEditorLoop(loop: boolean): void {
  const binding = editor.getState().binding;
  if (binding) binding.run.loop = loop;
  editor.setState({ loop });
}

export function seekEditor(time: number): void {
  editor.getState().binding?.run.seek(time);
}

export function setEditorZoom(zoom: number): void {
  editor.setState({ zoom: Math.min(Math.max(zoom, 5), 400) });
}

/** Downloads the sequence as JSON: its sources by name and content hash, no motion data. */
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

/** Opens a saved sequence; its sources whose files are at hand are baked again. */
export function openSequence(file: File): Promise<void> {
  return busy(async () => {
    const sequence = readSequence(await file.text());
    editor.setState({ sequence, selected: undefined });
    const character = editor.getState().binding?.character;
    if (character) await bakeAll(character);
    editor.getState().binding?.run.seek(0);
  });
}
