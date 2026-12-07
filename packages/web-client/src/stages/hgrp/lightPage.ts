import { LightGroupsComponent } from '@ecs/components/rendering/LightGroupsComponent';
import { hgrpStage } from './characters';

// The Character Info pages that have a light group, in the data's tab order (lighting.json `states`
// keys)
export const HGRP_LIGHT_PAGES = [
  'overview',
  'weapon',
  'equip',
  'skill',
  'document',
  'upgrade',
] as const;
export type HGRPLightPage = (typeof HGRP_LIGHT_PAGES)[number];

export const hgrpLightRig = {
  // The page every character's rig is lit for; Character Info opens on the overview, which
  // the formation screens share
  page: 'overview' as HGRPLightPage,
};

/** How many lights the loaded characters' rigs hold in total. */
export function hgrpLoadedLightCount(): number {
  return hgrpStage.characters.reduce((sum, character) => sum + character.lights, 0);
}

/**
 * Light every rig for `page`. With `fade` the groups cross-fade over the tween, as a page change
 * does; without, the page's group is lit at once, as when Character Info opens on it.
 */
export function setHGRPLightPage(
  page: HGRPLightPage,
  { fade = true }: { fade?: boolean } = {},
): void {
  hgrpLightRig.page = page;
  for (const character of hgrpStage.characters) {
    character.entity?.tryGetComponent(LightGroupsComponent)?.lightScreen(page, { fade });
  }
}
