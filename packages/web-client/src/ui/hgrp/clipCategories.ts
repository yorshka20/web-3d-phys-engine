// What a clip is for, read off the client's clip naming: `A_actor_<actor>_<tail>` (NPC sets use
// `A_npc_`), the tail's first word naming the system that plays it. The clip pool holds
// thousands of clips per stage, so the picker sorts them by this instead of by file.

export type ClipCategoryId =
  | 'info'
  | 'battle'
  | 'movement'
  | 'relax'
  | 'performance'
  | 'overlay'
  | 'technical'
  | 'other';

export const CLIP_CATEGORIES: readonly { id: ClipCategoryId; label: string }[] = [
  { id: 'info', label: 'Character Info' },
  { id: 'battle', label: 'Battle' },
  { id: 'movement', label: 'Movement' },
  { id: 'relax', label: 'Relax & interaction' },
  { id: 'performance', label: 'Performances' },
  { id: 'overlay', label: 'Overlays' },
  { id: 'technical', label: 'Technical' },
  { id: 'other', label: 'Other' },
];

export interface ClipCategory {
  category: ClipCategoryId;
  // A finer group within the category (the Character Info page, the kind of battle move)
  group: string;
  // The clip's name without the `A_actor_<actor>_` prefix: what tells clips apart in a list
  // that already says whose they are
  tail: string;
}

const ACTOR_PREFIX = /^A_(?:actor|npc)_[^_]+_/i;

// Character Info's pages, in the order the client lists them; a transition belongs to the page
// it is not the overview of (`ui_overview_to_weapon` is the weapon page's)
const INFO_PAGES: readonly [RegExp, string][] = [
  [/relax/, 'Relax'],
  [/weapon/, 'Weapon'],
  [/equip/, 'Equipment'],
  [/skill/, 'Skills'],
  [/upgrade|ungrade/, 'Upgrade'],
  [/overview/, 'Overview'],
];

const BATTLE_GROUPS: readonly [RegExp, string][] = [
  [/dead|blown|hit/, 'Hit & knockdown'],
  [/dodge|avoid/, 'Dodge'],
  [/ult/, 'Ultimate'],
  [/skill/, 'Skills'],
  [/atk|attack/, 'Attacks'],
];

const MOVEMENT = new Map([
  ['idle', 'Idle'],
  ['walk', 'Walk'],
  ['run', 'Run'],
  ['sprint', 'Sprint'],
  ['dash', 'Sprint'],
  ['fall', 'Fall'],
]);

const OVERLAYS = new Map([
  ['cloth', 'Cloth'],
  ['hair', 'Hair'],
  ['tail', 'Tail'],
  ['lookat', 'Look-at'],
  ['happy', 'Mood'],
  ['wind', 'Wind'],
  ['ao', 'Lean'],
]);

const TECHNICAL = new Set(['t', '02', 'onlycloth', 'uncommon', 'curve']);

// `customized_[virtual_]<kind>_*`: the performance system's held states and one-shot actions
const PERFORMANCE_GROUPS = new Map([
  ['state', 'States'],
  ['single', 'Single actions'],
  ['battle', 'Battle'],
  ['air', 'Battle'],
  ['walk', 'Movement'],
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

function firstMatch(table: readonly [RegExp, string][], text: string, fallback: string): string {
  return table.find(([pattern]) => pattern.test(text))?.[1] ?? fallback;
}

/** The category of a clip, from its file name (without any `<folder>/` pool prefix). */
export function categorizeClip(clipName: string): ClipCategory {
  const tail = clipName.replace(ACTOR_PREFIX, '');
  const lower = tail.toLowerCase();
  const [head, second = ''] = lower.split('_');
  const result = (category: ClipCategoryId, group: string): ClipCategory => ({
    category,
    group,
    tail,
  });

  if (head === 'uiteam') return result('info', 'Team');
  if (head === 'gacha') return result('info', 'Gacha');
  if (head === 'ui' || head === 'weapon') {
    const pages = lower.replace(/^ui_/, '');
    const notOverview = pages.replace(/overview/g, '');
    return result(
      'info',
      firstMatch(INFO_PAGES, notOverview, firstMatch(INFO_PAGES, pages, 'Other')),
    );
  }
  if (head === 'battle' || head === 'combo' || head === 'attack' || head === 'ult') {
    if (lower.includes('uncommon_trs')) return result('technical', 'Root transforms');
    return result('battle', firstMatch(BATTLE_GROUPS, lower, 'Stance & transitions'));
  }
  const movement = MOVEMENT.get(head);
  if (movement) return result('movement', movement);
  if (head === 'relax') return result('relax', 'Relax');
  if (head === 'interact') return result('relax', 'Interaction');
  if (head === 'customized' || head === 'custoimzed') {
    const kind = second === 'virtual' ? lower.split('_')[2] : second;
    return result('performance', PERFORMANCE_GROUPS.get(kind) ?? 'Other');
  }
  const overlay = OVERLAYS.get(head);
  if (overlay) return result('overlay', overlay);
  if (TECHNICAL.has(head)) return result('technical', 'Poses & data');
  return result('other', 'Other');
}
