import { LightGroupsComponent } from '@ecs/components/rendering/LightGroupsComponent';
import { hgrpStage } from './characters';

// The Character Info pages that have a light group, in the game's tab order (lighting.json
// `states` keys)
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
  // What the panel reports: how many lights the loaded rigs hold in total
  loaded: 0,
  // The page every character's rig is lit for; Character Info opens on the overview, which
  // the formation screens share
  page: 'overview' as HGRPLightPage,
};

/**
 * Light every rig for `page`. With `fade` the groups cross-fade over the tween, as a page change
 * does in game; without, the page's group is lit at once, as when Character Info opens on it.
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
