import { quat, vec3 } from 'gl-matrix';
import { sampleCarriedFrame } from '../locomotion/rootMotion';
import type {
  AnimClipSource,
  AnimContribution,
  AnimLayerSample,
  AnimOverlaySample,
  AnimPlayback,
  ClipOrigin,
} from '../graph/program';
import type { AnimPoseSource } from '../graph/source';
import type { CameraPose, CameraSampler } from '../camera/pose';
import type { ClipFrame as AnimationClipFrame } from '../clip/types';
import type { FacialRig, FacialSampler } from '../facial/facial';
import {
  runningItemAt,
  sequenceDuration,
  trackItems,
  type Sequence,
  type SequenceItem,
} from './types';

const NO_OVERLAYS: AnimOverlaySample[] = [];
const NO_LAYERS: AnimLayerSample[] = [];
const FACIAL_TRACKS = ['face', 'lip'] as const;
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

const atTranslation = vec3.create();
const atRotation = quat.create();
const turned = vec3.create();

// a ← a · (translation, rotation)
function compose(a: ClipOrigin, translation: vec3, rotation: quat): void {
  vec3.add(a.translation, a.translation, vec3.transformQuat(turned, translation, a.rotation));
  quat.multiply(a.rotation, a.rotation, rotation);
  quat.normalize(a.rotation, a.rotation);
}

/**
 * Where each item's carried frame (AnimationClip.frame) starts, items by start: the first's in
 * point stands at the entity's home, and every later item's in point where the item before it
 * stands when it starts. So a cut picks up where the timeline left the character instead of
 * jumping to wherever its source stood at that moment. `complete` is false while a clip is
 * not attached (its frame counts as standing still).
 */
export function sequenceOrigins(
  sorted: readonly SequenceItem[],
  clipOf: (item: SequenceItem) => { frame?: AnimationClipFrame } | undefined,
): { origins: ClipOrigin[]; complete: boolean } {
  const origins: ClipOrigin[] = [];
  let complete = true;
  sorted.forEach((item, k) => {
    const clip = clipOf(item);
    if (!clip) complete = false;
    const origin: ClipOrigin = { translation: vec3.create(), rotation: quat.create() };
    if (k > 0) {
      const previous = sorted[k - 1];
      const before = origins[k - 1];
      vec3.copy(origin.translation, before.translation);
      quat.copy(origin.rotation, before.rotation);
      const time = itemTimeAt(previous, item.start);
      sampleCarriedFrame(clipOf(previous)?.frame, time, atTranslation, atRotation);
      compose(origin, atTranslation, atRotation);
    }
    sampleCarriedFrame(clip?.frame, item.in, atTranslation, atRotation);
    quat.invert(atRotation, atRotation);
    vec3.transformQuat(atTranslation, atTranslation, atRotation);
    vec3.negate(atTranslation, atTranslation);
    compose(origin, atTranslation, atRotation);
    origins.push(origin);
  });
  return { origins, complete };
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
  // A clock the timeline follows while it gives a time (the music's), in place of `advance`'s
  clock: (() => number | undefined) | undefined;
  // The camera animation a camera source plays (in the frame the motions are placed in)
  cameraOf: ((source: string) => CameraSampler | undefined) | undefined;
  // The ctrl weights a face or lip source plays, on the character's rig
  facialOf: ((source: string) => FacialSampler | undefined) | undefined;
  private readonly facialItems: SequenceItem[] = [];
  private readonly facialSamplers: FacialSampler[] = [];
  private from = 0;
  private cut: number | undefined;
  private sorted: SequenceItem[] = [];
  private sortedOf: Sequence | undefined;
  private origins: Map<SequenceItem, ClipOrigin> | undefined;
  private originsNow: Map<SequenceItem, ClipOrigin> | undefined;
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
    const external = this.clock?.();
    if (external !== undefined) {
      this.from = this.time;
      this.time = external;
      if (this.time < this.from) this.seek(external);
      return;
    }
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
    if (this.sortedOf !== this.sequence) {
      this.sorted = [...trackItems(this.sequence, 'body')].sort((a, b) => a.start - b.start);
      this.sortedOf = this.sequence;
      this.origins = undefined;
    }
    if (!this.origins) {
      const { origins, complete } = sequenceOrigins(this.sorted, (item) =>
        clips(this.clipOf(item.source)),
      );
      const byItem = new Map(this.sorted.map((item, k) => [item, origins[k]]));
      // A clip attached later moves the origins after it: worked out again next frame
      if (complete) this.origins = byItem;
      this.originsNow = byItem;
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
      contribution.origin = this.originsNow?.get(item);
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

  /** The camera track's pose now into `out`; false where no camera item has the view. */
  camera(out: CameraPose): boolean {
    const item = runningItemAt(this.sequence, 'camera', this.time);
    const sampler = item && this.cameraOf?.(item.source);
    if (!item || !sampler) return false;
    sampler(itemTimeAt(item, this.time), out);
    return true;
  }

  /**
   * The face and lip tracks' ctrl weights now, into `out` over the resting `pose`: the
   * regions they key give the resting pose up, and the two tracks add. Undefined where neither
   * has a running item (the face is the character's own); else whether they pause the blink.
   */
  facial(rig: FacialRig, pose: Float32Array, out: Float32Array): boolean | undefined {
    let running = 0;
    for (const kind of FACIAL_TRACKS) {
      const item = runningItemAt(this.sequence, kind, this.time);
      const sampler = item && this.facialOf?.(item.source);
      if (item && sampler) {
        this.facialItems[running] = item;
        this.facialSamplers[running++] = sampler;
      }
    }
    if (running === 0) return undefined;
    out.set(pose);
    let pausesBlink = false;
    for (let k = 0; k < running; k++) {
      const { regions } = this.facialSamplers[k];
      for (let c = 0; c < out.length; c++) if (regions.has(rig.ctrlRegion[c])) out[c] = 0;
      pausesBlink ||= this.facialSamplers[k].pausesBlink;
    }
    for (let k = 0; k < running; k++) {
      this.facialSamplers[k].add(itemTimeAt(this.facialItems[k], this.time), out);
    }
    return pausesBlink;
  }

  takeInertialization(): number | undefined {
    const cut = this.cut;
    this.cut = undefined;
    return cut;
  }
}
