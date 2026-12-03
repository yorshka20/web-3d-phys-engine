import { World } from '@ecs/core/ecs/World';
import { sceneLights } from '@renderer/webGPU/renderer/sceneLights';
import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';

import type { CameraConfig } from '../../app/boot';
import { cameraViews } from '../../ui/camera/views';
import { mountHGRPWorkbench } from '../../ui/hgrp/mount';
import { applyFloorSettings } from '../backdrop';
import { resetHGRPStage } from './characters';
import { installHGRPFocus } from './focus';
import { hgrpEnvironment, selectHGRPEnvironment } from './environment';
import { HGRPLightRigSystem } from './lightRig';
import { captureStudioLook } from './lookPresets';
import { HGRPAttachmentSystem } from './attachments';
import { installHGRPAutomation } from './automation';

// Stage B: the converted HGRP characters render through the HGRP material family — materials
// joined from preset.json by glb material name. The roster, the lazy per-character load and
// the row layout all live in characters.ts; this file is the stage's wiring only.
export const HGRP_CAMERA: CameraConfig = {
  target: [0, -0.2, 0],
  distance: 9,
  elevationDegrees: 8,
  fov: 30,
};

export async function createHGRPStage(world: World) {
  // Dark studio backdrop (linear light, pre-tonemap): a bright one washes the picture out and
  // makes the characters' values hard to judge
  sceneSettings.clearColor = [0.06, 0.06, 0.065];
  applyFloorSettings();
  // Character Info is always lit by the page's group of the character's light rig
  sceneLights.enabled = true;
  // The calibrated defaults are the Studio look; every other look is a variant of it
  captureStudioLook();

  await resetHGRPStage();
  void selectHGRPEnvironment(hgrpEnvironment.hdri);

  world.addSystem(new HGRPAttachmentSystem());
  world.addSystem(new HGRPLightRigSystem());
  // The camera keys frame this stage's characters, and a double-click picks one
  installHGRPFocus(world);
  // A showcase turns around its subject: the camera starts locked on whoever is framed
  cameraViews().setLocked(true);
  // The stage's whole UI: roster, transport and the inspector that replaces the debug panel
  mountHGRPWorkbench(world);
  // The URL's scene request and the window.hgrp API an automated client drives the stage with
  installHGRPAutomation(world);

  return { ownsUI: true };
}
