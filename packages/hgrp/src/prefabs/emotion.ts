import { FacialComponent } from '@ecs/components/rendering/FacialComponent';
import type { HGRPContent } from '../content';
import { hgrpFacialEmotion } from '../readers/emotion';
import { hgrpCharacterModel, type HGRPCharacter } from './character';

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
