import type { FacialSampler } from '@animation/facial/facial';
import { mmdFacialSampler, type MmdFaceTable } from '@animation/mmd/face';
import { readVmd, VMD_FRAME_RATE } from '@animation/mmd/vmd';
import { hgrpCharacterModel, type HGRPCharacter } from './character';

/** The two parts a motion file's expressions split into: the mouth's, and the rest of the face. */
export type HGRPMmdFacePart = 'face' | 'lip';

type Drive = readonly [ctrl: string, weight?: number][];

// Both sides of a ctrl pair
const both = (stem: string): Drive => [[`${stem}_L_ctrl`], [`${stem}_R_ctrl`]];

/**
 * MMD's standard expressions on the HGRP face rig. The ctrl names are the same on every
 * character's rig; an expression maps to the rig's nearest authored shape, not a measured fit.
 * Sides are the character's own, as in both naming schemes (ウィンク closes the left eye).
 */
const LIP: Readonly<Record<string, Drive>> = {
  あ: [['mouth_a_normal_ctrl']],
  い: [['mouth_i_normal_ctrl']],
  う: [['mouth_u_normal_ctrl']],
  え: [['mouth_e_normal_ctrl']],
  お: [['mouth_o_normal_ctrl']],
  ワ: [['mouth_a_happy_ctrl']],
  ん: [['mouth_bizui_a_M_ctrl']],
  にやり: [['mouth_happy_s_ctrl']],
  にやり２: [['mouth_happy_m_ctrl']],
  口横狭め: [['mouth_scale_d_M_ctrl']],
  ω: [['mouth_happysquint_a_ctrl']],
  てへぺろ: [['mouth_tsundere_a_ctrl']],
};

const FACE: Readonly<Record<string, Drive>> = {
  まばたき: both('eye_thinkcloseeyes_a'),
  ウィンク: [['eye_thinkcloseeyes_a_L_ctrl']],
  ウィンク右: [['eye_thinkcloseeyes_a_R_ctrl']],
  笑い: both('eye_happy_l'),
  ウィンク２: [['eye_happy_l_L_ctrl']],
  ｳｨﾝｸ２右: [['eye_happy_l_R_ctrl']],
  なごみ: both('eye_relax_a'),
  びっくり: both('eye_surprised_l'),
  じと目: both('eye_disdain_a'),
  怒り目: both('eye_angry_m'),
  真面目: both('brow_serious_a'),
  困る: both('brow_worried_a'),
  困る左: [['brow_worried_a_L_ctrl']],
  困る右: [['brow_worried_a_R_ctrl']],
  にこり: both('brow_happy_m'),
  怒り: both('brow_angry_m'),
  怒り左: [['brow_angry_m_L_ctrl']],
  怒り右: [['brow_angry_m_R_ctrl']],
  上: both('brow_offset_u'),
  上左: [['brow_offset_u_L_ctrl']],
  上右: [['brow_offset_u_R_ctrl']],
  下: both('brow_offset_d'),
  下左: [['brow_offset_d_L_ctrl']],
  下右: [['brow_offset_d_R_ctrl']],
};

const tableOf = (drives: Readonly<Record<string, Drive>>): MmdFaceTable =>
  new Map(
    Object.entries(drives).map(([name, drive]) => [
      name,
      drive.map(([ctrl, weight = 1]) => ({ ctrl, weight })),
    ]),
  );

const TABLES: Readonly<Record<HGRPMmdFacePart, MmdFaceTable>> = {
  face: tableOf(FACE),
  lip: tableOf(LIP),
};

/** The parts of a motion file's expressions the rig can play: the mouth's, the rest of the face's. */
export function hgrpMmdFaceParts(morphs: Iterable<string>): HGRPMmdFacePart[] {
  const names = [...morphs];
  return (['face', 'lip'] as const).filter((part) => names.some((name) => TABLES[part].has(name)));
}

/**
 * One part of a motion file's expressions on the character's face rig; undefined when the file
 * keys none of the part's expressions the rig has. Throws when the character has no face rig.
 */
export function hgrpMmdFace(
  character: HGRPCharacter,
  vmd: ArrayBuffer,
  part: HGRPMmdFacePart,
): { sample: FacialSampler; duration: number } | undefined {
  const rig = hgrpCharacterModel(character)?.facial;
  if (!rig) throw new Error(`${character.assetId}: no face rig`);
  const { morphs } = readVmd(vmd);
  const sample = mmdFacialSampler(morphs, TABLES[part], rig);
  if (!sample) return undefined;
  let last = 0;
  for (const [name, track] of morphs) {
    if (TABLES[part].has(name)) last = Math.max(last, track.frames[track.frames.length - 1]);
  }
  return { sample, duration: last / VMD_FRAME_RATE };
}
