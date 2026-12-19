import { systemBundle, type SystemBundle } from '../../core/ecs/SystemBundle';
import { SoundSystem } from './SoundSystem';
import { SpeakerSystem } from './SpeakerSystem';

/** What the entities of a scene sound and say. */
export function audioSystems(): SystemBundle {
  return systemBundle('audio', [new SpeakerSystem(), new SoundSystem()]);
}
