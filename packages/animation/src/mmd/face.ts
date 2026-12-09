import type { FacialRegion, FacialRig, FacialSampler } from '../facial/facial';
import { sampleVmdMorph } from './sample';
import { VMD_FRAME_RATE, type VmdMorphTrack } from './vmd';

/** What an MMD expression drives on a face rig: ctrls by name, each at a share of its weight. */
export type MmdFaceTable = ReadonlyMap<string, readonly { ctrl: string; weight: number }[]>;

/**
 * A motion's expressions (its morph tracks) on a face rig, through `table`: each ctrl takes the
 * sum of the expressions that drive it. Expressions the table lacks, and ctrls the rig lacks,
 * are left out; undefined when nothing is left. Keying an eye pauses the blink: the motion
 * blinks its own.
 */
export function mmdFacialSampler(
  morphs: ReadonlyMap<string, VmdMorphTrack>,
  table: MmdFaceTable,
  rig: FacialRig,
): FacialSampler | undefined {
  const drives: { track: VmdMorphTrack; ctrl: number; weight: number }[] = [];
  const regions = new Set<FacialRegion>();
  for (const [name, track] of morphs) {
    for (const { ctrl, weight } of table.get(name) ?? []) {
      const index = rig.ctrlIndex.get(ctrl);
      if (index === undefined) continue;
      drives.push({ track, ctrl: index, weight });
      regions.add(rig.ctrlRegion[index]);
    }
  }
  if (drives.length === 0) return undefined;
  return {
    regions,
    pausesBlink: regions.has('eyeL') || regions.has('eyeR'),
    add(time, out) {
      const frame = time * VMD_FRAME_RATE;
      for (const { track, ctrl, weight } of drives) {
        out[ctrl] += sampleVmdMorph(track, frame) * weight;
      }
    },
  };
}
