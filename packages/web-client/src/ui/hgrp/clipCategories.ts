// What a clip is for, read off the client's clip naming: `A_actor_<actor>_<tail>` (NPC sets use
// `A_npc_`), the tail's first word naming the system that plays it. The clip pool holds
// thousands of clips per stage, so the picker sorts them by this instead of by file.

import type { Text } from '../i18n/text';

export type ClipCategoryId =
  | 'info'
  | 'battle'
  | 'movement'
  | 'interaction'
  | 'performance'
  | 'pose'
  | 'other'
  | 'unlisted';

export const CLIP_CATEGORIES: readonly { id: ClipCategoryId; label: Text }[] = [
  { id: 'info', label: { en: 'Character Info', zh: '角色信息' } },
  { id: 'battle', label: { en: 'Battle', zh: '战斗' } },
  { id: 'movement', label: { en: 'Movement', zh: '移动' } },
  { id: 'interaction', label: { en: 'Interaction', zh: '交互' } },
  { id: 'performance', label: { en: 'Performances', zh: '表演' } },
  { id: 'pose', label: { en: 'Reference poses', zh: '参考姿势' } },
  { id: 'other', label: { en: 'Other', zh: '其他' } },
];

export interface ClipCategory {
  category: ClipCategoryId;
  // A finer group within the category (the Character Info page, the kind of battle move)
  group: Text;
  // The clip's name without the `A_actor_<actor>_` prefix: what tells clips apart in a list
  // that already says whose they are
  tail: string;
}

const OTHER: Text = { en: 'Other', zh: '其他' };

const ACTOR_PREFIX = /^A_(?:actor|npc)_[^_]+_/i;

// Character Info's pages, in the order the client lists them; a transition belongs to the page
// it is not the overview of (`ui_overview_to_weapon` is the weapon page's)
const INFO_PAGES: readonly [RegExp, Text][] = [
  [/relax/, { en: 'Relax', zh: '休闲' }],
  [/weapon/, { en: 'Weapon', zh: '武器' }],
  [/equip/, { en: 'Equipment', zh: '装备' }],
  [/skill/, { en: 'Skills', zh: '技能' }],
  [/upgrade|ungrade/, { en: 'Upgrade', zh: '升级' }],
  [/overview/, { en: 'Overview', zh: '总览' }],
];

const BATTLE_GROUPS: readonly [RegExp, Text][] = [
  [/dead|blown|hit/, { en: 'Hit & knockdown', zh: '受击与倒地' }],
  [/dodge|avoid/, { en: 'Dodge', zh: '闪避' }],
  [/ult/, { en: 'Ultimate', zh: '终结技' }],
  [/skill/, { en: 'Skills', zh: '技能' }],
  [/atk|attack/, { en: 'Attacks', zh: '攻击' }],
];

const MOVEMENT = new Map([
  ['idle', { en: 'Idle', zh: '待机' }],
  ['walk', { en: 'Walk', zh: '走' }],
  ['run', { en: 'Run', zh: '跑' }],
  ['sprint', { en: 'Sprint', zh: '疾跑' }],
  ['dash', { en: 'Sprint', zh: '疾跑' }],
  ['fall', { en: 'Fall', zh: '下落' }],
]);

// Inputs to the in-world Animator's layers and parameter-driven blend trees (NPCAnimDefine's
// LoopBodyAddLayer / LoopClothAddLayer / LookatBody layers, AnimCurveDef's Cloth* / Hair*
// parameters): the game never plays one alone, so the picker does not list them
const LAYER_INPUTS = new Map([
  ['cloth', { en: 'Cloth', zh: '衣物' }],
  ['hair', { en: 'Hair', zh: '头发' }],
  ['tail', { en: 'Tail', zh: '尾巴' }],
  ['lookat', { en: 'Look-at', zh: '注视' }],
  ['happy', { en: 'Mood', zh: '情绪' }],
  ['wind', { en: 'Wind', zh: '风' }],
  ['ao', { en: 'Lean', zh: '倾斜' }],
]);

// Clips that are not motion: root-transform and curve containers, and the cloth-only T-pose
const NOT_MOTION = new Set(['uncommon', 'curve', 'onlycloth']);

// `customized_[virtual_]<kind>_*`: the performance system's held states and one-shot actions
const PERFORMANCE_GROUPS = new Map([
  ['state', { en: 'States', zh: '状态' }],
  ['single', { en: 'Single actions', zh: '单次动作' }],
  ['battle', { en: 'Battle', zh: '战斗' }],
  ['air', { en: 'Battle', zh: '战斗' }],
  ['walk', { en: 'Movement', zh: '移动' }],
]);

/**
 * Whether a clip is the open-world copy of a performance the same set also holds as its
 * Character Info clip (`relax_sp_01` beside `ui_relax_sp_01`). The two are separate assets of
 * one performance: the world copy is humanoid and carries the in-world Animator's weights, the
 * `ui_` one is a Character Info controller state's motion and the one its props and effects are
 * paired with, so a list showing both shows the same performance twice and only one of them
 * complete. Across the roster the only clips with such a twin are the relax set.
 */
export function isWorldTwinOfCharacterInfoClip(
  clipName: string,
  setClipNames: ReadonlySet<string>,
): boolean {
  const prefix = ACTOR_PREFIX.exec(clipName)?.[0];
  if (prefix === undefined) return false;
  const tail = clipName.slice(prefix.length);
  return !tail.toLowerCase().startsWith('ui_') && setClipNames.has(`${prefix}ui_${tail}`);
}

function firstMatch(table: readonly [RegExp, Text][], text: string, fallback: Text): Text {
  return table.find(([pattern]) => pattern.test(text))?.[1] ?? fallback;
}

/** The category of a clip, from its file name (without any `<folder>/` pool prefix). */
export function categorizeClip(clipName: string): ClipCategory {
  const tail = clipName.replace(ACTOR_PREFIX, '');
  const lower = tail.toLowerCase();
  const [head, second = ''] = lower.split('_');
  const result = (category: ClipCategoryId, group: Text): ClipCategory => ({
    category,
    group,
    tail,
  });

  // Before the head word: an additive or mesh-space layer is named after the clip it is layered
  // on (`idle_loop_additive`), a camera clip after the move it frames (`battle_skill_ult_cam`,
  // which keys only the camera's field of view)
  if (/_additive(?:_|$)/.test(lower))
    return result('unlisted', { en: 'Additive layer', zh: '叠加层' });
  if (lower.endsWith('_meshspace'))
    return result('unlisted', { en: 'Mesh-space layer', zh: '网格空间层' });
  if (lower.endsWith('_cam')) return result('unlisted', { en: 'Camera', zh: '相机' });
  if (head === 'uiteam') return result('info', { en: 'Team', zh: '编队' });
  if (head === 'gacha') return result('info', { en: 'Gacha', zh: '寻访' });
  if (head === 'ui' || head === 'weapon') {
    const pages = lower.replace(/^ui_/, '');
    const notOverview = pages.replace(/overview/g, '');
    return result(
      'info',
      firstMatch(INFO_PAGES, notOverview, firstMatch(INFO_PAGES, pages, OTHER)),
    );
  }
  if (head === 'battle' || head === 'combo' || head === 'attack' || head === 'ult') {
    if (lower.includes('uncommon_trs')) return result('unlisted', { en: 'Data', zh: '数据' });
    return result(
      'battle',
      firstMatch(BATTLE_GROUPS, lower, { en: 'Stance & transitions', zh: '架势与过渡' }),
    );
  }
  const movement = MOVEMENT.get(head);
  if (movement) return result('movement', movement);
  if (head === 'relax') return result('interaction', { en: 'Relax', zh: '休闲' });
  if (head === 'interact') return result('interaction', { en: 'Interaction', zh: '交互' });
  if (head === 'customized' || head === 'custoimzed') {
    const kind = second === 'virtual' ? lower.split('_')[2] : second;
    return result('performance', PERFORMANCE_GROUPS.get(kind) ?? OTHER);
  }
  const layer = LAYER_INPUTS.get(head);
  if (layer) return result('unlisted', layer);
  if (/^(?:\d+_)?t_pose$/.test(lower)) return result('pose', { en: 'T-pose', zh: 'T 姿势' });
  if (NOT_MOTION.has(head)) return result('unlisted', { en: 'Data', zh: '数据' });
  return result('other', { en: 'Other', zh: '其他' });
}
