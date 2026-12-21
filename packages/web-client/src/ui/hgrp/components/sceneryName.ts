import type { HGRPSceneEntry, HGRPSceneryId } from '../../../stages/hgrp/scenery';
import type { Messages } from './messages';

/** What the UI calls a set: a catalog set by its message, a published scene by its own name. */
export function sceneryName(
  id: HGRPSceneryId,
  scenes: readonly HGRPSceneEntry[],
  sets: Messages['scene']['sets'],
): string {
  const published = scenes.find((scene) => scene.id === id);
  return published?.name ?? (sets as Readonly<Record<string, string>>)[id] ?? id;
}
