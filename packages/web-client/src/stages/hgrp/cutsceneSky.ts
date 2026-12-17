import { type HGRPLoadedSky, loadHGRPCutsceneSky } from '@hgrp/prefabs/cutsceneSky';
import { sceneEnvironment } from '@renderer/webGPU/renderer/sceneEnvironment';
import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';

import { hgrpContent } from './characters';
import { hgrpEnvironment, setHGRPSky } from './environment';

/** A cutscene's own sun and sky standing by, whatever set it plays in. */
export interface HGRPCutsceneLight {
  /** Lights the stage by them; they are seen where the set is open to the sky. */
  show(): void;
  /** Puts the stage's own light back, but for what was changed since. */
  remove(): void;
}

// The light the stage's picture is calibrated for, sun and ambient together (sceneSettings' own)
const CALIBRATED_LIGHT = sceneSettings.lightIntensity + sceneSettings.ambientIntensity;
const LUMINANCE = [0.2126, 0.7152, 0.0722];

/** Loads the sun and sky the cutscene `id` brings; undefined for one without. */
export async function loadHGRPCutsceneLight(id: string): Promise<HGRPCutsceneLight | undefined> {
  const sky = await loadHGRPCutsceneSky(hgrpContent().assets, id);
  if (!sky) return undefined;
  let giveBack = () => {};
  return {
    show() {
      giveBack();
      giveBack = lightBy(sky);
    },
    remove() {
      giveBack();
      giveBack = () => {};
    },
  };
}

// The cutscene's light is in the exposed light of the game's picture, whose eye adapts to the whole
// of it: the balance of sun and sky is kept, and their sum brought to what the stage's exposure is
// for
function lightBy({ sun, ambient, image }: HGRPLoadedSky): () => void {
  const direct = sun.intensity * sun.color.reduce((sum, c, k) => sum + c * LUMINANCE[k], 0);
  const level = CALIBRATED_LIGHT / (direct + ambient);
  const undo = [
    override(sceneSettings, {
      lightDirection: [...sun.direction],
      lightColor: [...sun.color],
      lightIntensity: sun.intensity * level,
      ambientIntensity: ambient * level,
    }),
    override(sceneEnvironment, { source: 'hdri', hdri: image, yaw: 0 }),
  ];
  const { sky: look } = hgrpEnvironment;
  setHGRPSky({ sky: true });
  return () => {
    for (const back of undo) back();
    setHGRPSky({ sky: look });
  };
}

// Sets fields of a shared settings object; what it returns puts back those still as set
function override<T extends object>(settings: T, change: Partial<T>): () => void {
  const keys = Object.keys(change) as (keyof T)[];
  const before = keys.map((key) => settings[key]);
  Object.assign(settings, change);
  return () => {
    keys.forEach((key, k) => {
      if (settings[key] === change[key]) settings[key] = before[k];
    });
  };
}
