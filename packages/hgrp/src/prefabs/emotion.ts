import { FacialComponent } from '@ecs/components/rendering/FacialComponent';
import { facialEmotion, type FacialEmotion, type FacialRig } from '@animation/facial/facial';
import type { HGRPContent } from '../content';
import type { HGRPEmotionLibrary } from '../formats/emotions';
import { hgrpCharacterModel, type HGRPCharacter } from './character';

/** An emotion of the library on a face rig: its pose and the blink it schedules. */
export function hgrpFacialEmotion(
  library: HGRPEmotionLibrary,
  rig: FacialRig,
  name: string,
): FacialEmotion {
  const emotion = library.emotions[name];
  if (!emotion) throw new Error(`[hgrp] no emotion ${name} in the library`);
  const anim = emotion.blink && library.anims[emotion.blink.anim];
  return facialEmotion(
    rig,
    name,
    emotion.pose,
    emotion.blink &&
      anim && {
        interval: emotion.blink.interval,
        intervalRandomRange: emotion.blink.intervalRandomRange,
        speed: emotion.blink.speed,
        duration: anim.duration,
        sampleRate: library.sampleRate,
        curves: anim.curves,
      },
  );
}

/** The emotion the character's face rests in now. */
export function hgrpEmotionName(character: HGRPCharacter): string | undefined {
  const face = character.entity?.tryGetComponent(FacialComponent);
  return face?.emotion?.name ?? hgrpCharacterModel(character)?.facial?.resting.name;
}

/**
 * Rests the character's face in the library's `name`, or in its own resting emotion when
 * undefined. Throws when the character has no face rig or the set no emotion library.
 */
export async function setHGRPEmotion(
  content: HGRPContent,
  character: HGRPCharacter,
  name: string | undefined,
): Promise<void> {
  const rig = hgrpCharacterModel(character)?.facial;
  const face = character.entity?.tryGetComponent(FacialComponent);
  if (!rig || !face) throw new Error(`[hgrp] ${character.label}: no face rig`);
  if (name === undefined || name === rig.resting.name) {
    face.emotion = undefined;
    return;
  }
  const library = await content.emotions();
  if (!library) throw new Error('[hgrp] the asset set has no emotion library');
  face.emotion = hgrpFacialEmotion(library, rig, name);
}
