import type {
  AnimClipSource,
  AnimContribution,
  AnimLayerSample,
  AnimOverlaySample,
  AnimPlayback,
} from '../graph/program';
import type { AnimPoseSource } from '../graph/source';
import { sequenceDuration, type Sequence, type SequenceItem } from './types';

const NO_OVERLAYS: AnimOverlaySample[] = [];
const NO_LAYERS: AnimLayerSample[] = [];
// A share below this is dropped: what faded out has no measurable part in the pose
const NEGLIGIBLE = 1e-4;

/** Where an item's cut is at timeline time `t`: held at its ends, or wrapped where it loops. */
export function itemTimeAt(item: SequenceItem, t: number): number {
  const length = item.out - item.in;
  const played = Math.max(0, t - item.start) * (item.speed ?? 1);
  if (item.loop && length > 0) return item.in + (played % length);
  return item.in + Math.min(played, length);
}

function fadeIn(item: SequenceItem, t: number): number {
  const blend = item.blendIn ?? 0;
  if (!(blend > 0)) return t >= item.start ? 1 : 0;
  const x = Math.min(Math.max((t - item.start) / blend, 0), 1);
  return x * x * (3 - 2 * x);
}

/** One weighted item of a track at a time. */
export interface SequenceShare {
  item: SequenceItem;
  weight: number;
}

/**
 * A track's items at timeline time `t`: the latest item that has
 * started takes its fade-in share, and what remains goes to the one before it, and so on — so
 * an item fades in over whatever played before it while that plays on, and a gap holds the item
 * before it at its last frame. Before the first item starts, the first item holds its in point.
 * `sorted` is the track's items by start.
 */
export function sharesAt(sorted: readonly SequenceItem[], t: number, out: SequenceShare[]): void {
  out.length = 0;
  let latest = -1;
  while (latest + 1 < sorted.length && sorted[latest + 1].start <= t) latest++;
  if (latest < 0) {
    if (sorted.length > 0) out.push({ item: sorted[0], weight: 1 });
    return;
  }
  let remaining = 1;
  for (let k = latest; k >= 0 && remaining > NEGLIGIBLE; k--) {
    const share = k === 0 ? 1 : fadeIn(sorted[k], t);
    const weight = remaining * share;
    if (weight > NEGLIGIBLE) out.push({ item: sorted[k], weight });
    remaining -= weight;
  }
}

/**
 * A sequence played on one character: the timeline's clock, and the pose its body track gives
 * at that time. The pose is a function of the time alone, so a seek needs nothing but the new
 * time, and a frame rendered offline is the frame played.
 *
 * `clipOf` names the clip a source plays as on this character (its bake). An edit replaces
 * `sequence` rather than changing it in place.
 */
export class SequenceRun implements AnimPoseSource {
  time = 0;
  // Wraps to the start at the end; otherwise holds there
  loop = true;
  private from = 0;
  private cut: number | undefined;
  private sorted: SequenceItem[] = [];
  private sortedOf: Sequence | undefined;
  private readonly shares: SequenceShare[] = [];
  private readonly output: AnimContribution[] = [];
  private readonly pool: AnimContribution[] = [];
  private readonly playback: AnimPlayback = {
    clip: undefined as never,
    time: 0,
    elapsed: 0,
    loop: false,
    speed: 1,
    state: undefined,
  };

  constructor(
    public sequence: Sequence,
    private readonly clipOf: (source: string) => string,
  ) {}

  get duration(): number {
    return sequenceDuration(this.sequence);
  }

  seek(seconds: number): void {
    this.time = this.from = Math.min(Math.max(seconds, 0), this.duration);
    // A jump nothing should decay across: any running inertialization ends
    this.cut = 0;
  }

  advance(delta: number): void {
    const duration = this.duration;
    this.from = this.time;
    let time = this.time + delta;
    if (time > duration) time = this.loop && duration > 0 ? time % duration : duration;
    // A wrap is a cut back to the start, like a seek
    if (time < this.from) this.seek(time);
    else this.time = time;
  }

  evaluate(clips: AnimClipSource): readonly AnimContribution[] {
    this.output.length = 0;
    const track = this.sequence.tracks.find((candidate) => candidate.kind === 'body');
    if (!track) return this.output;
    if (this.sortedOf !== this.sequence) {
      this.sorted = [...track.items].sort((a, b) => a.start - b.start);
      this.sortedOf = this.sequence;
    }
    sharesAt(this.sorted, this.time, this.shares);
    let total = 0;
    for (const { item, weight } of this.shares) {
      const clip = clips(this.clipOf(item.source));
      if (!clip) continue;
      const contribution = (this.pool[this.output.length] ??= {
        clip,
        time: 0,
        previous: 0,
        weight: 0,
        overlays: NO_OVERLAYS,
        state: undefined,
        elapsed: 0,
      });
      contribution.clip = clip;
      contribution.time = itemTimeAt(item, this.time);
      contribution.previous = itemTimeAt(item, this.from);
      contribution.weight = weight;
      contribution.elapsed = Math.max(0, this.time - item.start);
      this.output.push(contribution);
      total += weight;
    }
    // A source not baked yet leaves its share to the rest
    if (total > 0 && total < 1) for (const c of this.output) c.weight /= total;
    return this.output;
  }

  layers(): readonly AnimLayerSample[] {
    return NO_LAYERS;
  }

  current(): AnimPlayback | undefined {
    let heaviest: AnimContribution | undefined;
    for (const c of this.output) if (!heaviest || c.weight > heaviest.weight) heaviest = c;
    if (!heaviest) return undefined;
    const playback = this.playback;
    playback.clip = heaviest.clip;
    playback.time = heaviest.time;
    playback.elapsed = heaviest.elapsed;
    return playback;
  }

  takeInertialization(): number | undefined {
    const cut = this.cut;
    this.cut = undefined;
    return cut;
  }
}
