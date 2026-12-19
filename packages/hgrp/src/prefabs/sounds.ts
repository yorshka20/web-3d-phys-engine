import type { SoundNode } from '@ecs/audio/events';
import { SoundBank } from '@ecs/audio/SoundBank';
import type { SpeakerVoices } from '@ecs/components/audio/SpeakerComponent';
import type { HGRPContent } from '../content';
import { HGRP_SOUNDS_SCHEMA, type HGRPSounds } from '../formats/sounds';
import type { HGRPCharacter } from './character';

/** What a character sounds with: its sound events and their files, and what it says when. */
export interface HGRPCharacterSounds {
  bank: SoundBank;
  voices: SpeakerVoices | undefined;
  // Every file of it
  files: ReadonlySet<string>;
}

/** Never rejects: a character without sounds, or whose sounds cannot be read, is silent. */
export async function loadHGRPSounds(
  { assets }: HGRPContent,
  character: HGRPCharacter,
): Promise<HGRPCharacterSounds | undefined> {
  const path = character.source.soundsPath;
  if (!path) return undefined;
  try {
    const { events, voices } = await assets.json<HGRPSounds>(
      path,
      HGRP_SOUNDS_SCHEMA,
      'hgrp-cook convert --battle-only',
    );
    const folder = path.slice(0, path.lastIndexOf('/'));
    const bank = new SoundBank(character.label, events, (file) =>
      assets.file(`${folder}/audio/${file}`)?.read(),
    );
    const files = new Set<string>();
    for (const action of Object.values(events).flat()) {
      if (action.kind === 'play') collect(action.play, files);
    }
    return { bank, voices: voices ?? undefined, files };
  } catch (error) {
    console.error(`[hgrp] ${character.label}: sounds failed to load`, error);
    return undefined;
  }
}

function collect(node: SoundNode, files: Set<string>): void {
  if (node.kind === 'sound') files.add(node.file);
  else if (node.kind === 'switch') {
    for (const { items } of node.cases) for (const item of items) collect(item, files);
  } else for (const item of node.items) collect(item, files);
}
