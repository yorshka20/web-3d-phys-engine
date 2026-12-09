import type { AnimClipSource, AnimContribution, AnimLayerSample, AnimPlayback } from './program';

/**
 * Whatever poses a skeleton frame by frame, as the animation system reads it: a pose graph's run
 * (`AnimGraphInstance`) or a timeline's (`SequenceRun`). A frame is `advance` (while playing),
 * then `evaluate` and `layers`.
 */
export interface AnimPoseSource {
  advance(delta: number, clips: AnimClipSource): void;
  evaluate(clips: AnimClipSource): readonly AnimContribution[];
  layers(clips: AnimClipSource): readonly AnimLayerSample[];
  current(clips: AnimClipSource): AnimPlayback | undefined;
  takeInertialization(): number | undefined;
}
