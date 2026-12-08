import { findVmdDiscontinuities, type VmdDiscontinuity } from '@animation/mmd/filter';
import { bakeMmdClip, unplayedMmdBones } from '@animation/mmd/retarget';
import { readVmd } from '@animation/mmd/vmd';
import { hgrpMmdTarget } from '../readers/mmdTarget';
import { hgrpCharacterModel, type HGRPCharacter } from './character';

export interface HGRPMmdMotion {
  clip: string;
  duration: number;
  frames: number;
  // The motion's moving bones the semi-standard skeleton lacks: model-specific, not played
  unplayed: string[];
  // Frames at which the motion data itself jumps (cuts, glitches)
  jumps: VmdDiscontinuity[];
  settings: HGRPMmdBakeSettings;
  bakeMs: number;
}

/** How a motion is fitted to the character as it is baked (see `MmdBakeOptions`). */
export interface HGRPMmdBakeSettings {
  softIk: number;
  smoothing: number;
}

export const HGRP_MMD_BAKE_DEFAULTS: HGRPMmdBakeSettings = { softIk: 0.02, smoothing: 1 };

// Clips attach by a fresh name: the model's clip lookup is rebuilt when its clip count changes
let loaded = 0;

/**
 * Bakes a VMD file's motion onto the character and attaches it as one of the model's clips,
 * ready to play by the returned name. Throws when the character is not loaded or its skeleton
 * is not one a motion can drive.
 */
export function attachHGRPMmdMotion(
  character: HGRPCharacter,
  vmd: ArrayBuffer,
  label: string,
  settings: HGRPMmdBakeSettings = HGRP_MMD_BAKE_DEFAULTS,
): HGRPMmdMotion {
  const model = hgrpCharacterModel(character);
  if (!model) throw new Error(`${character.assetId}: not loaded`);
  const target = hgrpMmdTarget(model);
  if (!target) throw new Error(`${character.assetId}: no humanoid skeleton to drive`);
  const motion = readVmd(vmd);
  const started = performance.now();
  const clip = bakeMmdClip(target, motion, { name: `mmd/${++loaded}/${label}`, ...settings });
  const bakeMs = performance.now() - started;
  (model.animations ??= []).push(clip);
  return {
    clip: clip.name,
    duration: clip.duration,
    frames: motion.frameCount,
    unplayed: unplayedMmdBones(motion),
    jumps: findVmdDiscontinuities(motion),
    settings,
    bakeMs,
  };
}
