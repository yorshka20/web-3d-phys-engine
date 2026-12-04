import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';

/**
 * The time a free-running effect clock stands at after this frame. While the presentation
 * clock is frozen (sceneSettings.shaderClock, set for reproducible captures) a running clock
 * takes that time, so every free effect on screen shows the same frozen moment the shading
 * does; a paused clock keeps the time its owner set.
 */
export function freeClockTime(
  paused: boolean | undefined,
  elapsed: number,
  deltaTime: number,
): number {
  if (paused) return elapsed;
  return sceneSettings.shaderClock ?? elapsed + deltaTime;
}
