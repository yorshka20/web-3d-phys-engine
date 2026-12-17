import { fadeIn, type SequenceShare } from '../sequence/evaluate';
import { itemLength, type SequenceItem } from '../sequence/types';
import type { Cutscene, CutsceneLight, CutsceneLine, CutsceneSpan } from './types';

// What a cutscene's plain tracks say at a time. Each is a function of the time alone, like a
// sequence's pose: a seek, a pause and a frame rendered offline all read the same.

export function runsAt(span: CutsceneSpan, t: number): boolean {
  return span.start <= t && t < span.start + span.duration;
}

/** Whether the actor is seen at `t`. */
export function seenAt(visible: readonly CutsceneSpan[] | undefined, t: number): boolean {
  return visible === undefined || visible.some((span) => runsAt(span, t));
}

/** The share of its intensity the light shines with at `t`; 0, it is off. */
export function lightShareAt({ visible, dimmer }: CutsceneLight, t: number): number {
  if (!seenAt(visible, t)) return 0;
  if (!dimmer) return 1;
  const { start, sampleRate, values } = dimmer;
  const at = Math.min(Math.max((t - start) * sampleRate, 0), values.length - 1);
  const k = Math.floor(at);
  return values[k] + ((values[k + 1] ?? values[k]) - values[k]) * (at - k);
}

/** The line spoken at `t`: the latest to have started. */
export function lineAt(lines: readonly CutsceneLine[], t: number): CutsceneLine | undefined {
  let found: CutsceneLine | undefined;
  for (const line of lines) {
    if (runsAt(line, t) && (!found || line.start >= found.start)) found = line;
  }
  return found;
}

export interface CutsceneScreen {
  // The share of `color` over the picture, 0..1
  fade: number;
  color: [number, number, number];
  // The aspect the picture is cut to; undefined, the whole screen
  aspect: number | undefined;
}

/** The fade and the bars at `t`. */
export function screenAt(cues: Cutscene['screen'], t: number): CutsceneScreen {
  const out: CutsceneScreen = { fade: 0, color: [0, 0, 0], aspect: undefined };
  let latest = -Infinity;
  for (const cue of cues) {
    if (cue.kind === 'letterbox') {
      if (runsAt(cue, t)) out.aspect = cue.aspect;
    } else if (cue.start <= t && cue.start >= latest) {
      latest = cue.start;
      const x = cue.duration > 0 ? Math.min((t - cue.start) / cue.duration, 1) : 1;
      out.fade = cue.from + (cue.to - cue.from) * x;
      out.color = cue.color;
    }
  }
  return out;
}

// Shots this close follow one another: the seconds are sums of cut lengths
const CONTIGUOUS = 1e-3;

const endOf = (shot: SequenceItem) => shot.start + itemLength(shot);

// The latest of the first `count` shots that still runs at `t`, or ended within `slack` of it
function runningBefore(
  sorted: readonly SequenceItem[],
  count: number,
  t: number,
  slack: number,
): SequenceItem | undefined {
  for (let k = count - 1; k >= 0; k--) {
    if (sorted[k].start <= t && t < endOf(sorted[k]) + slack) return sorted[k];
  }
  return undefined;
}

// The shot that has the view at `t`: the latest running, or past the last, the one that ended last
function shotAt(sorted: readonly SequenceItem[], t: number): SequenceItem | undefined {
  const running = runningBefore(sorted, sorted.length, t, 0);
  if (running || sorted.length === 0 || sorted[sorted.length - 1].start > t) return running;
  return sorted.reduce((last, shot) => (endOf(shot) > endOf(last) ? shot : last));
}

/**
 * The shots that share the view at `t`, the latest first: each has its fade-in's part of what the
 * ones after it leave, over the shot that had the view when it started, which plays on. What the
 * shares leave of 1 is the viewer's camera: a gap, or a shot fading in out of one. The last shot
 * holds its end. `sorted` is by start.
 */
export function shotSharesAt(
  sorted: readonly SequenceItem[],
  t: number,
  out: SequenceShare[],
): void {
  out.length = 0;
  let remaining = 1;
  let shot = shotAt(sorted, t);
  while (shot && remaining > 0) {
    const weight = remaining * fadeIn(shot, t);
    if (weight > 0) out.push({ item: shot, weight });
    remaining -= weight;
    shot = runningBefore(sorted, sorted.indexOf(shot), shot.start, CONTIGUOUS);
  }
}
