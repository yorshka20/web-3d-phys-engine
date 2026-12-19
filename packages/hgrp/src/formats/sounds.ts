import type { SoundEvents } from '@ecs/audio/events';
import type { SpeakerVoices } from '@ecs/components/audio/SpeakerComponent';

export const HGRP_SOUNDS_SCHEMA = 1;

/**
 * What a character sounds like (`<actor>/sounds.json`, hgrp-cook battle): the sound events its
 * skills, hits, projectiles and lines name, whose files are `<actor>/audio/<file>`, and what it
 * says at each trigger (null: it has no voice in the set).
 */
export interface HGRPSounds {
  schemaVersion: typeof HGRP_SOUNDS_SCHEMA;
  events: SoundEvents;
  voices: SpeakerVoices | null;
}
