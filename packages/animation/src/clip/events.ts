/**
 * A clip's AnimationEvents (`extras.HGRP_events`, scripts/hgrp/clip-glb.mjs): what the authored
 * gameplay scripts are told when the playhead passes a time — `SetWetIntensity` wets the character,
 * `WeaponVisible` shows a weapon, `PostAudioEvent` plays a sound. Events are dispatched by
 * `functionName`, and each handler reads the one parameter it is written for.
 */
export interface ClipEvent {
  time: number; // seconds into the clip
  functionName: string;
  stringParameter: string;
  floatParameter: number;
  intParameter: number;
}

/** Read `extras.HGRP_events` of an animation, sorted by time; an empty list for a clip without any. */
export function readClipEventExtras(extras: unknown): ClipEvent[] {
  const json = (extras as { HGRP_events?: Partial<ClipEvent>[] } | undefined)?.HGRP_events;
  return (json ?? [])
    .map((event) => {
      if (typeof event.time !== 'number' || typeof event.functionName !== 'string') {
        throw new Error(`HGRP_events: an event without a time or a function name`);
      }
      return {
        time: event.time,
        functionName: event.functionName,
        stringParameter: event.stringParameter ?? '',
        floatParameter: event.floatParameter ?? 0,
        intParameter: event.intParameter ?? 0,
      };
    })
    .sort((a, b) => a.time - b.time);
}

/**
 * The events a playhead passes moving from clip time `from` to `to` over `wraps` loop
 * boundaries, in the order they fire — Unity's rule: an event fires when the playhead reaches
 * its time, so a window is open at its start and closed at its end, and a state entered at
 * time 0 (`from` < 0) fires the events keyed at 0. With wraps > 0 the window runs from `from`
 * to the clip's end, through the whole clip wraps − 1 more times, then from 0 to `to`.
 */
export function clipEventsPassed(
  events: readonly ClipEvent[],
  duration: number,
  from: number,
  to: number,
  wraps: number,
  out: ClipEvent[],
): void {
  if (events.length === 0) return;
  const take = (lo: number, hi: number, includeLo: boolean) => {
    for (const event of events) {
      if ((includeLo ? event.time >= lo : event.time > lo) && event.time <= hi) out.push(event);
    }
  };
  if (wraps <= 0) {
    if (to > from) take(from, to, false);
    return;
  }
  take(from, duration, false);
  for (let i = 1; i < wraps; i++) take(0, duration, true);
  take(0, to, true);
}
