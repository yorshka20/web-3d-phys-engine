import type {
  VfxAnimation,
  VfxEffect,
  VfxNodeTrack,
  VfxSceneDark,
} from '@renderer/assets/vfx/types';
import type { RenderMaterialOverride } from '@renderer/frame/types';
import { mat4, quat, vec3 } from 'gl-matrix';

type Vec4 = [number, number, number, number];

interface MaterialWrites extends RenderMaterialOverride {
  floats: Record<string, number>;
  vectors: Record<string, Vec4>;
}

interface NodeTrack {
  animation: VfxAnimation;
  track: VfxNodeTrack;
}

/** A VFXSceneDark's fields at one time (VfxSceneDark). */
export interface SceneDarkState {
  dark: number;
  color: vec3;
  saturation: number | null;
}

/**
 * An effect prefab's nodes posed at an effect time: each node at its rest transform and
 * activity (VfxEffect.nodes) unless one of the effect's Animator clips (VfxEffect.animations)
 * keys it. A clip plays from the end of the effect's delay (EffectInstance keeps its Animators
 * culled and its EffectAnimation stopped until then, so the nodes rest) at its state's speed,
 * and one that does not loop holds its last frame. Between sampled frames positions and scales
 * interpolate linearly, rotations spherically, and activity and renderer enabling keep the
 * earlier frame's value. Material properties (VfxNodeTrack.material) interpolate linearly.
 */
export class EffectPose {
  private readonly effect: VfxEffect;
  private readonly tracks: NodeTrack[][];
  private readonly locals: mat4[];
  private readonly localActive: Uint8Array;
  private readonly toRoot: mat4[];
  private readonly chainActive: Uint8Array;
  private readonly composed: Uint8Array;
  private readonly start: number;
  private time = Number.NaN;
  // Sampled frame of the posed time: frames i and j, u of the way from i to j
  private i = 0;
  private j = 0;
  private u = 0;

  private readonly position = vec3.create();
  private readonly rotation = quat.create();
  private readonly scale = vec3.create();
  private readonly from = quat.create();
  private readonly to = quat.create();

  constructor(effect: VfxEffect) {
    this.effect = effect;
    this.start = Math.max(0, effect.logic?.delay ?? 0);
    const count = effect.nodes.length;
    this.tracks = Array.from({ length: count }, () => []);
    for (const animation of effect.animations ?? []) {
      for (const track of animation.tracks) this.tracks[track.node]?.push({ animation, track });
    }
    this.locals = Array.from({ length: count }, () => mat4.create());
    this.toRoot = Array.from({ length: count }, () => mat4.create());
    this.localActive = new Uint8Array(count);
    this.chainActive = new Uint8Array(count);
    this.composed = new Uint8Array(count);
  }

  /** Whether any clip keys the effect's nodes. */
  static animates(effect: VfxEffect): boolean {
    return (effect.animations ?? []).some((animation) => animation.tracks.length > 0);
  }

  /**
   * Whether node `index` can be active at some time: every node on its chain is active at rest
   * or switched on by a clip.
   */
  canBeActive(index: number): boolean {
    for (let n = index, guard = 0; n >= 0 && guard < this.effect.nodes.length; guard++) {
      const node = this.effect.nodes[n];
      if (!node) break;
      const switched = this.tracks[n].some(({ track }) => track.active?.some((value) => value));
      if (!node.active && !switched) return false;
      n = node.parent;
    }
    return true;
  }

  /** Whether a clip drives material properties on node `index`'s renderer. */
  drivesMaterial(index: number): boolean {
    return this.tracks[index]?.some(({ track }) => track.material) ?? false;
  }

  /**
   * The material properties the clips drive on node `index`'s renderer at the posed time;
   * undefined when none do.
   */
  materialAt(index: number): RenderMaterialOverride | undefined {
    let out: MaterialWrites | undefined;
    for (const { animation, track } of this.tracks[index]) {
      const material = track.material;
      if (!material || this.time < this.start) continue;
      out ??= { keywords: [], floats: {}, vectors: {}, textures: {} };
      this.frame(animation, this.time - this.start);
      const { i, j, u } = this;
      for (const [name, values] of Object.entries(material.floats ?? {})) {
        out.floats[name] = values[i] * (1 - u) + values[j] * u;
      }
      for (const [name, values] of Object.entries(material.vectors ?? {})) {
        const v: Vec4 = [0, 0, 0, 0];
        for (let c = 0; c < 4; c++) v[c] = values[i * 4 + c] * (1 - u) + values[j * 4 + c] * u;
        out.vectors[name] = v;
      }
    }
    return out;
  }

  /**
   * `sceneDark`'s fields at the posed time, as its node's clips key them over its authored
   * values, into `out`; whether it is enabled and every node on its chain active.
   */
  sceneDarkAt(sceneDark: VfxSceneDark, out: SceneDarkState): boolean {
    out.dark = sceneDark.dark;
    vec3.copy(out.color, sceneDark.color);
    out.saturation = sceneDark.saturation;
    let enabled = sceneDark.enabled;
    if (this.time >= this.start) {
      for (const { animation, track } of this.tracks[sceneDark.node] ?? []) {
        const keyed = track.sceneDark;
        if (!keyed || animation.frames < 1) continue;
        this.frame(animation, this.time - this.start);
        const { i, j, u } = this;
        if (keyed.dark) out.dark = keyed.dark[i] * (1 - u) + keyed.dark[j] * u;
        if (keyed.color) lerp3(out.color, keyed.color, i, j, u);
        if (keyed.saturation && out.saturation !== null) {
          out.saturation = keyed.saturation[i] * (1 - u) + keyed.saturation[j] * u;
        }
        if (keyed.enabled) enabled = keyed.enabled[i] !== 0;
      }
    }
    return this.compose(sceneDark.node, 0) && enabled;
  }

  /**
   * Whether node `index`'s renderer is enabled at the posed time: as its clips key it
   * (VfxNodeTrack.enabled), else as it rests (`rest`, the cooked renderer's `enabled`).
   */
  enabledAt(index: number, rest: boolean): boolean {
    let enabled = rest;
    if (this.time < this.start) return enabled;
    for (const { animation, track } of this.tracks[index] ?? []) {
      if (!track.enabled || animation.frames < 1) continue;
      this.frame(animation, this.time - this.start);
      enabled = track.enabled[this.i] !== 0;
    }
    return enabled;
  }

  /** Whether a clip switches node `index`'s renderer on at some frame. */
  canBeEnabled(index: number, rest: boolean): boolean {
    return (
      rest || (this.tracks[index]?.some(({ track }) => track.enabled?.some((v) => v)) ?? false)
    );
  }

  /** Whether every clip holds its last frame from effect time `time` on. */
  settled(time: number): boolean {
    return (this.effect.animations ?? []).every(
      (animation) =>
        !animation.loop &&
        time >= this.start + Math.max(animation.frames - 1, 0) / (animation.rate * animation.speed),
    );
  }

  /** Poses the nodes at effect time `time`. */
  at(time: number): void {
    if (time === this.time) return;
    this.time = time;
    this.composed.fill(0);
    this.effect.nodes.forEach((node, index) => {
      vec3.copy(this.position, node.position);
      quat.normalize(this.rotation, node.rotation);
      vec3.copy(this.scale, node.scale);
      let active = node.active;
      if (time >= this.start) {
        for (const { animation, track } of this.tracks[index]) {
          active = this.sample(animation, track, time - this.start, active);
        }
      }
      mat4.fromRotationTranslationScale(
        this.locals[index],
        this.rotation,
        this.position,
        this.scale,
      );
      this.localActive[index] = active ? 1 : 0;
    });
  }

  /**
   * The transform from node `index` to the effect root at the posed time, into `out`, and
   * whether every node on its chain is active.
   */
  nodeToRoot(index: number, out: mat4): boolean {
    const active = this.compose(index, 0);
    mat4.copy(out, this.toRoot[index]);
    return active;
  }

  private compose(index: number, depth: number): boolean {
    if (this.composed[index]) return this.chainActive[index] === 1;
    const parent = this.effect.nodes[index].parent;
    let active = this.localActive[index] === 1;
    // The depth guard stops a malformed cycle
    if (parent >= 0 && parent < this.effect.nodes.length && depth < this.effect.nodes.length) {
      active = this.compose(parent, depth + 1) && active;
      mat4.multiply(this.toRoot[index], this.toRoot[parent], this.locals[index]);
    } else {
      mat4.copy(this.toRoot[index], this.locals[index]);
    }
    this.chainActive[index] = active ? 1 : 0;
    this.composed[index] = 1;
    return active;
  }

  // The sampled frames of `animation` `time` seconds into its clip, into i, j and u
  private frame(animation: VfxAnimation, time: number): void {
    const last = Math.max(animation.frames - 1, 0);
    let frame = Math.max(0, time) * animation.speed * animation.rate;
    frame = animation.loop && last > 0 ? frame % last : Math.min(frame, last);
    this.i = Math.min(Math.floor(frame), last);
    this.j = Math.min(this.i + 1, last);
    this.u = frame - this.i;
  }

  // Writes the track's channels `time` seconds into the clip over the current local values;
  // returns the activity
  private sample(
    animation: VfxAnimation,
    track: VfxNodeTrack,
    time: number,
    active: boolean,
  ): boolean {
    if (animation.frames < 1) return active;
    this.frame(animation, time);
    const { i, j, u } = this;
    if (track.position) lerp3(this.position, track.position, i, j, u);
    if (track.scale) lerp3(this.scale, track.scale, i, j, u);
    if (track.rotation) {
      const r = track.rotation;
      quat.set(this.from, r[i * 4], r[i * 4 + 1], r[i * 4 + 2], r[i * 4 + 3]);
      quat.set(this.to, r[j * 4], r[j * 4 + 1], r[j * 4 + 2], r[j * 4 + 3]);
      quat.slerp(this.rotation, this.from, this.to, u);
      quat.normalize(this.rotation, this.rotation);
    }
    return track.active ? track.active[i] !== 0 : active;
  }
}

function lerp3(out: vec3, values: number[], i: number, j: number, u: number): void {
  for (let c = 0; c < 3; c++) out[c] = values[i * 3 + c] * (1 - u) + values[j * 3 + c] * u;
}
