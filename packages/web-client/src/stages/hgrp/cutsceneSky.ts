import { type HGRPLoadedSky, loadHGRPCutsceneSky } from '@hgrp/prefabs/cutsceneSky';
import { sceneEnvironment } from '@renderer/webGPU/renderer/sceneEnvironment';
import { sceneSettings } from '@renderer/webGPU/renderer/sceneSettings';

import { hgrpContent } from './characters';
import { hgrpEnvironment, setHGRPSky } from './environment';

/** A cutscene's own suns and skies standing by, whatever set it plays in. */
export interface HGRPCutsceneLight {
  /**
   * Lights the stage by the one of `time`; they are seen where the set is open to the sky. The
   * cutscene's lamps are exposed with them.
   */
  show(time: number): void;
  /** Puts the stage's own light back, but for what was changed since. */
  remove(): void;
}

/** Loads the suns and skies the cutscene `id` brings; undefined for one without. */
export async function loadHGRPCutsceneLight(id: string): Promise<HGRPCutsceneLight | undefined> {
  const skies = await loadHGRPCutsceneSky(hgrpContent().assets, id);
  if (!skies) return undefined;
  let shown: HGRPLoadedSky | undefined;
  let giveBack = () => {};
  return {
    show(time) {
      const sky = skies.filter(({ start }) => start <= time).at(-1) ?? skies[0];
      if (sky === shown) return;
      giveBack();
      giveBack = lightBy(sky);
      shown = sky;
    },
    remove() {
      giveBack();
      giveBack = () => {};
      shown = undefined;
    },
  };
}

function lightBy({ exposure, sun, ambient, image }: HGRPLoadedSky): () => void {
  const level = sceneSettings.exposure / exposure;
  const undo = [
    override(sceneSettings, {
      exposure,
      lightDirection: [...sun.direction],
      lightColor: [...sun.color],
      lightIntensity: sun.intensity,
      ambientIntensity: ambient,
      // The backdrop is no part of the cutscene: it stays as bright as it was
      clearColor: sceneSettings.clearColor.map((c) => c * level) as [number, number, number],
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
