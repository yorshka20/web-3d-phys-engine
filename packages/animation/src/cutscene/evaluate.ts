import type { Cutscene, CutsceneLine, CutsceneSpan } from './types';

// What a cutscene's plain tracks say at a time. Each is a function of the time alone, like a
// sequence's pose: a seek, a pause and a frame rendered offline all read the same.

export function runsAt(span: CutsceneSpan, t: number): boolean {
  return span.start <= t && t < span.start + span.duration;
}

/** Whether the actor is seen at `t`. */
export function seenAt(visible: readonly CutsceneSpan[] | undefined, t: number): boolean {
  return visible === undefined || visible.some((span) => runsAt(span, t));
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
