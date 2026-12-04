import type { AnimatedModel } from '../rig';
import type { AnimClipSource } from './program';

// A model's clips by name, rebuilt as clips are attached
const clipSources = new WeakMap<AnimatedModel, { count: number; source: AnimClipSource }>();

/** Finds the model's attached clips by name (AnimationClip.name). */
export function clipSourceOf(model: AnimatedModel): AnimClipSource {
  const animations = model.animations ?? [];
  let entry = clipSources.get(model);
  if (!entry || entry.count !== animations.length) {
    const byName = new Map(animations.map((animation) => [animation.name, animation]));
    entry = { count: animations.length, source: (name) => byName.get(name) };
    clipSources.set(model, entry);
  }
  return entry.source;
}
