import { facialEmotion, type FacialEmotion, type FacialRig } from '@animation/facial/facial';
import type { HGRPEmotionLibrary } from '../formats/emotions';

/** An emotion of the library on a face rig: its pose and the blink it schedules. */
export function hgrpFacialEmotion(
  library: HGRPEmotionLibrary,
  rig: FacialRig,
  name: string,
): FacialEmotion {
  const emotion = library.emotions[name];
  if (!emotion) throw new Error(`[hgrp] no emotion ${name} in the library`);
  const blink = emotion.blink && library.anims[emotion.blink.anim];
  const speye = emotion.speye && library.anims[emotion.speye.anim];
  return facialEmotion(
    rig,
    name,
    emotion.pose,
    emotion.blink &&
      blink && {
        interval: emotion.blink.interval,
        intervalRandomRange: emotion.blink.intervalRandomRange,
        speed: emotion.blink.speed,
        duration: blink.duration,
        sampleRate: library.sampleRate,
        curves: blink.curves,
      },
    emotion.speye &&
      speye && {
        speed: emotion.speye.speed,
        duration: speye.duration,
        sampleRate: library.sampleRate,
        curves: speye.curves,
      },
  );
}
