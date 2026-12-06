import type { SkillKey } from '@animation/locomotion/graph';

// What a character's ultimate leaves behind once cast: the state its behaviour branches into
// for a while. The skill data holds what the state replaces (the modes, the timelines' slot
// changes and listeners) but not which ultimate opens which state, how long it lasts, or which
// instant skill a listener hears: those links live in data the asset set does not carry, so
// they are written here per character, by its template id.

export interface HGRPUltimateState {
  // The mode (the character's `modes`) the ultimate opens and its seconds; a mode without a
  // known length stays closed. For a mode the data opens and closes itself (a buff of no end
  // switches it), the seconds cap each opening
  mode?: { id: string; seconds?: number };
  // Keys the ultimate maps to another skill, for the seconds the ultimate's blackboard entry
  // `seconds` holds
  keys?: { key: SkillKey; skill: string; seconds: { blackboard: string } }[];
  // The instant skills (none to play) whose cast the listeners of a skill's timeline hear, by
  // the buffs those listeners check for
  signals?: Readonly<Record<string, readonly string[]>>;
}

export const HGRP_ULTIMATE_STATES: Readonly<Record<string, HGRPUltimateState>> = {
  // Provisional: the buff that opens the mode has no limited lifetime in the data
  chr_0016_laevat: { mode: { id: 'ult', seconds: 30 } },
  // The ultimate's own blackboard `duration`, which the buff opening the mode takes
  chr_0017_yvonne: { mode: { id: 'ult', seconds: 12 } },
  chr_0027_tangtang: { mode: { id: 'ult', seconds: 15 } },
  // The user's cap (2026-12-07): the mode's buff has no end of its own; the finishing skills
  // still end it earlier
  chr_0034_typhoea: { mode: { id: 'floating', seconds: 30 } },
  // Provisional: the data's 10 s is extended by every attack in the mode, by an amount it does
  // not hold
  chr_0030_zhuangfy: { mode: { id: 'UltMode', seconds: 30 } },
  // While the field the ultimate raises lives, the ultimate key casts the finisher, which maps
  // the key back
  chr_0032_lizhiyan: {
    keys: [
      {
        key: 'ultimate',
        skill: 'chr_0032_lizhiyan_ultimate_skill2',
        seconds: { blackboard: 'duration_aura' },
      },
    ],
  },
  // The skill key's end skill ends the ultimate's loop early
  chr_0035_liino: {
    signals: { chr_0035_liino_normal_skill_end: ['buff_chr_0035_liino_ultskill_end'] },
  },
};
