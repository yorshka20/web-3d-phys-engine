import { World } from '@ecs/core/ecs/World';
import { sceneLights } from '@renderer/webGPU/renderer/sceneLights';
import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';

import { mountHGRPWorkbench } from '../../ui/hgrp/mount';
import { applyFloorSettings } from '../backdrop';
import { hgrpStage, resetHGRPStage, setHGRPCharacterVisible } from './characters';
import { installHGRPFocus } from './focus';
import { hgrpEnvironment, selectHGRPEnvironment } from './environment';
import { HGRPLightRigSystem } from './lightRig';
import { captureStudioLook } from './lookPresets';
import { HGRPWeaponHideSystem } from './weaponHide';

// Stage B: the converted HGRP characters render through the HGRP material family — materials
// joined from preset.json by glb material name. The roster, the lazy per-character load and
// the row layout all live in characters.ts; this file is the stage's wiring only.
export async function createHGRPStage(world: World) {
  // Dark studio backdrop (linear light, pre-tonemap): a bright one washes the picture out and
  // makes the characters' values hard to judge
  sceneSettings.clearColor = [0.06, 0.06, 0.065];
  applyFloorSettings();
  // Character Info is always lit by the page's group of the character's light rig
  sceneLights.enabled = true;
  // The calibrated defaults are the Studio look; every other look is a variant of it
  captureStudioLook();

  resetHGRPStage();
  void selectHGRPEnvironment(hgrpEnvironment.hdri);

  world.addSystem(new HGRPWeaponHideSystem());
  world.addSystem(new HGRPLightRigSystem());
  // The camera keys frame this stage's characters, and a double-click picks one
  installHGRPFocus(world);
  // The stage's whole UI: roster, transport and the inspector that replaces the debug panel
  mountHGRPWorkbench(world);

  // The default line-up goes on stage through the same path as a roster click, so the
  // workbench sees each load start and finish
  for (const character of hgrpStage.characters) {
    if (character.visible) {
      await setHGRPCharacterVisible(world, character, true);
    }
  }

  return { ownsUI: true };
}
