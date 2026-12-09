// The emotion library every character's face rig shares (hgrp-cook emotions,
// `_global/emotions.json`): ctrl names are the same on every rig, so one library serves all.

export const HGRP_EMOTION_LIBRARY_SCHEMA = 1;

/** Weight per ctrl name. */
export type HGRPFacialPose = Record<string, number>;

export interface HGRPEmotion {
  pose: HGRPFacialPose;
  additive: boolean;
  // The phoneme family its speech uses: the poses `phonemes_<family>_<vowel>` (HGRP_LIPS)
  lips: number;
  // The blink it schedules: a face animation of `anims`
  blink?: { anim: string; interval: number; intervalRandomRange: number; speed: number };
  // The eye darting it plays (`anims`)
  speye?: { anim: string; speed: number };
}

export interface HGRPFacialAnim {
  duration: number;
  // Weight per frame at the library's sample rate, by ctrl name
  curves: Record<string, number[]>;
}

export interface HGRPEmotionLibrary {
  schemaVersion: typeof HGRP_EMOTION_LIBRARY_SCHEMA;
  sampleRate: number;
  emotions: Record<string, HGRPEmotion>;
  poses: Record<string, { pose: HGRPFacialPose; additive: boolean }>;
  anims: Record<string, HGRPFacialAnim>;
}

// phonemePoseLipsType -> the family the phoneme poses are named by
export const HGRP_LIPS: Readonly<Record<number, string>> = {
  1: 'normal',
  2: 'happy',
  3: 'sad',
  4: 'surprised',
  5: 'angry',
};
