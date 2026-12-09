/**
 * A timeline: tracks of items, each item a cut of a source motion placed at a time. Plain data,
 * saved as JSON; it names its sources and never holds their motion data.
 */
export interface Sequence {
  name: string;
  tracks: SequenceTrack[];
  sources: SequenceSource[];
}

export interface SequenceTrack {
  kind: 'body';
  name: string;
  items: SequenceItem[];
}

export interface SequenceItem {
  // SequenceSource.id
  source: string;
  // Where it starts on the timeline, seconds
  start: number;
  // The cut of the source it plays, source seconds
  in: number;
  out: number;
  speed?: number;
  // Plays the cut over again until the next item takes over
  loop?: boolean;
  // Seconds it takes to fade in over what played before it, which plays on meanwhile
  blendIn?: number;
}

/** A source an item plays: one part of a motion file, known by the file's content hash. */
export interface SequenceSource {
  // `<content hash>#<part>`
  id: string;
  // The file's name, to ask for it again by
  file: string;
  part: 'body';
  duration: number;
  // How the motion is fitted to a character as it is baked (MmdBakeOptions)
  fit: { softIk: number; smoothing: number };
}

export const SEQUENCE_FORMAT = 1;

export function emptySequence(name = 'untitled'): Sequence {
  return { name, tracks: [{ kind: 'body', name: 'body', items: [] }], sources: [] };
}

/** An item's length on the timeline (one pass of its cut). */
export function itemLength(item: SequenceItem): number {
  return (item.out - item.in) / (item.speed ?? 1);
}

/** Where the last item's single pass ends. */
export function sequenceDuration(sequence: Sequence): number {
  let end = 0;
  for (const track of sequence.tracks) {
    for (const item of track.items) end = Math.max(end, item.start + itemLength(item));
  }
  return end;
}

/** The JSON a sequence is saved as. */
export function writeSequence(sequence: Sequence): string {
  return JSON.stringify({ format: SEQUENCE_FORMAT, ...sequence }, null, 2);
}

/** Reads a saved sequence; throws on anything that is not one. */
export function readSequence(json: string): Sequence {
  const data = JSON.parse(json) as Partial<Sequence> & { format?: number };
  if (
    data.format !== SEQUENCE_FORMAT ||
    !Array.isArray(data.tracks) ||
    !Array.isArray(data.sources)
  ) {
    throw new Error('not a sequence file');
  }
  return { name: String(data.name ?? 'untitled'), tracks: data.tracks, sources: data.sources };
}
