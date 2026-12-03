import type { VfxAnimation, VfxEffect, VfxNodeTrack } from '@renderer/assets/vfx/types';
import { mat4, quat, vec3 } from 'gl-matrix';

interface NodeTrack {
  animation: VfxAnimation;
  track: VfxNodeTrack;
}

/**
 * An effect prefab's nodes posed at an effect time: each node at its rest transform and
 * activity (VfxEffect.nodes) unless one of the effect's Animator clips (VfxEffect.animations)
 * keys it. A clip plays from the effect's spawn at its state's speed, and one that does not
 * loop holds its last frame. Between sampled frames positions and scales interpolate linearly,
 * rotations spherically, and activity keeps the earlier frame's value.
 */
export class EffectPose {
  private readonly effect: VfxEffect;
  private readonly tracks: NodeTrack[][];
  private readonly locals: mat4[];
  private readonly localActive: Uint8Array;
  private readonly toRoot: mat4[];
  private readonly chainActive: Uint8Array;
  private readonly composed: Uint8Array;
  private time = Number.NaN;

  private readonly position = vec3.create();
  private readonly rotation = quat.create();
  private readonly scale = vec3.create();
  private readonly from = quat.create();
  private readonly to = quat.create();

  constructor(effect: VfxEffect) {
    this.effect = effect;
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

  /** Poses the nodes at effect time `time`. */
  at(time: number): void {
    if (time === this.time) return;
    this.time = time;
    this.composed.fill(0);
    this.effect.nodes.forEach((node, index) => {
      vec3.copy(this.position, node.position as vec3);
      quat.normalize(this.rotation, node.rotation as quat);
      vec3.copy(this.scale, node.scale as vec3);
      let active = node.active;
      for (const { animation, track } of this.tracks[index]) {
        active = this.sample(animation, track, time, active);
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

  // Writes the track's channels at `time` over the current local values; returns the activity
  private sample(
    animation: VfxAnimation,
    track: VfxNodeTrack,
    time: number,
    active: boolean,
  ): boolean {
    const last = animation.frames - 1;
    if (last < 0) return active;
    let frame = Math.max(0, time) * animation.speed * animation.rate;
    frame = animation.loop && last > 0 ? frame % last : Math.min(frame, last);
    const i = Math.min(Math.floor(frame), last);
    const j = Math.min(i + 1, last);
    const u = frame - i;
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
