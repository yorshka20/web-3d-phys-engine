import type { AnimationClip } from './types';

/** Whether the clip carries any of `tags` (AnimationClip.tags). */
export function clipTagged(clip: AnimationClip | undefined, tags: readonly string[]): boolean {
  return clip?.tags !== undefined && tags.some((tag) => clip.tags!.has(tag));
}
