// What the wardrobe's slots and the models its items come from are called on screen. The cook
// names a model by the game it is from and its folder there (`azur_109002`, `azur_body_04`); one
// cut from a character of the set by the character's folder (`hgrp_yvonne`); what a character wears
// of its own model is of the source `self`.

import { hgrpCharacterName, hgrpStage } from '../../stages/hgrp/characters';
import {
  HGRP_CHEST_SLOT,
  HGRP_FACE_SLOT,
  HGRP_HAIR_SLOT,
  type HGRPWardrobe,
} from '@hgrp/prefabs/dress';
import type { WardrobeEntry } from '@ecs/wardrobe/outfit';
import { layWardrobe, type WardrobeSlots } from '../workbench/Wardrobe';
import { type Locale, type Text, untranslated } from '../i18n/text';

const SLOTS: Readonly<Record<string, Text>> = {
  outfit: { en: 'Full outfit', zh: '整套' },
  body: { en: 'Body', zh: '身体' },
  face: { en: 'Face', zh: '脸' },
  hair: { en: 'Hair', zh: '头发' },
  headwear: { en: 'Headwear', zh: '头饰' },
  hood: { en: 'Hood', zh: '兜帽' },
  neckwear: { en: 'Neckwear', zh: '颈饰' },
  // Off, the body's own
  chest: { en: 'Chest', zh: '胸型' },
  // Off, the body's plain layer shows in their place
  undertop: { en: 'Underwear top', zh: '内衣' },
  underbottom: { en: 'Underwear bottom', zh: '内裤' },
  top: { en: 'Top', zh: '上衣' },
  outer: { en: 'Outerwear', zh: '外套' },
  sleeves: { en: 'Sleeves', zh: '袖子' },
  gloves: { en: 'Gloves', zh: '手套' },
  armAccessory: { en: 'Arm accessory', zh: '臂饰' },
  armGear: { en: 'Arm gear', zh: '臂部装备' },
  ring: { en: 'Ring', zh: '圆环' },
  dress: { en: 'Dress', zh: '连衣裙' },
  bottoms: { en: 'Trousers', zh: '裤子' },
  skirt: { en: 'Skirt', zh: '裙子' },
  belt: { en: 'Belt', zh: '腰带' },
  harness: { en: 'Harness', zh: '背带' },
  bag: { en: 'Bag', zh: '包' },
  cape: { en: 'Cape', zh: '披风' },
  wings: { en: 'Wings', zh: '翅膀' },
  ribbons: { en: 'Ribbons', zh: '飘带' },
  sideArmor: { en: 'Side armour', zh: '侧甲' },
  legwear: { en: 'Legwear', zh: '袜子' },
  chaps: { en: 'Chaps', zh: '裤腿' },
  legAccessory: { en: 'Leg accessory', zh: '腿饰' },
  legArmor: { en: 'Leg armour', zh: '腿甲' },
  shoes: { en: 'Shoes', zh: '鞋子' },
  feet: { en: 'Feet', zh: '脚' },
  hands: { en: 'Hands', zh: '手' },
  tail: { en: 'Tail', zh: '尾巴' },
  prop: { en: 'Prop', zh: '道具' },
};

const GAMES: Readonly<Record<string, Text>> = {
  azur: { en: 'Azur Promilia', zh: '蓝色星原' },
  wuwa: { en: 'Wuthering Waves', zh: '鸣潮' },
};

// The bodies several rigs share, each a source of its own
const SHARED_BODIES: Readonly<Record<string, Text>> = {
  body_girl: { en: 'Shared body (medium)', zh: '通用身体（中等）' },
  body_lady: { en: 'Shared body (tall)', zh: '通用身体（高个）' },
  body_girl_small: { en: 'Shared body (small)', zh: '通用身体（小个）' },
};

// The words of a folder's name; any other (a number) is shown as it is
const WORDS: Readonly<Record<string, Text>> = {
  body: { en: 'base body', zh: '素体' },
  // Bound to one character by its exporter
  fitted: { en: 'fitted', zh: '专配' },
  feet: { en: 'bare feet', zh: '裸足' },
  hands: { en: 'bare hands', zh: '裸手' },
  chest: { en: 'chest', zh: '胸型' },
  // Its face, its hair and what is worn in it, each on its own
  head: { en: 'head', zh: '头部' },
};

// What a wardrobe's lists are grouped by: the game a source is of, in the order listed
const GROUPS: readonly { of: (source: string) => boolean; label: Text }[] = [
  {
    of: (source) => source === SELF || source.startsWith('hgrp_'),
    label: { en: 'Arknights: Endfield', zh: '明日方舟：终末地' },
  },
  ...Object.entries(GAMES).map(([prefix, label]) => ({
    of: (source: string) => source.startsWith(`${prefix}_`),
    label,
  })),
  { of: (source) => source in SHARED_BODIES, label: { en: 'Shared bodies', zh: '通用身体' } },
  { of: () => true, label: { en: 'Other', zh: '其他' } },
];
const groupOf = (source: string) => GROUPS.findIndex(({ of }) => of(source));

export const wardrobeGroupName = (source: string): Text => GROUPS[groupOf(source)].label;

const SELF = 'self';
const OWN: Text = { en: 'Own', zh: '自己的' };

/** The slots that are no clothes: changing or taking off the clothes leaves what they hold. */
export const WARDROBE_HEAD_SLOTS: readonly string[] = [
  HGRP_FACE_SLOT,
  HGRP_HAIR_SLOT,
  HGRP_CHEST_SLOT,
];

// The sources listed nowhere: Azur Promilia's whole bodies, whose chest and outline are not right
// on the set's characters. Its base bodies (`azur_body_04`) and its clothes are listed.
const isHiddenSource = (source: string) => source.startsWith('azur_') && WHOLE_BODY.test(source);

/**
 * The wardrobe as it is picked from by source, without the hidden ones: what the character wears of
 * its own model belongs with its own clothes, which are cut from that model. The sources are in the
 * order of their groups.
 */
export function wardrobeBySource({ sources, catalog, ownSource }: HGRPWardrobe): {
  sources: HGRPWardrobe['sources'];
  catalog: readonly WardrobeEntry[];
} {
  return {
    sources: sources
      .filter(({ id }) => id !== SELF && !isHiddenSource(id))
      .sort((a, b) => groupOf(a.id) - groupOf(b.id)),
    catalog: catalog
      .filter(({ source }) => !isHiddenSource(source))
      .map((entry) => (entry.source === SELF ? { ...entry, source: ownSource } : entry)),
  };
}

/**
 * The slots with no row of their own, what the set has for them being unfit to pick. Many of its
 * underwear tops are torn and show through what is worn over them.
 */
export const WARDROBE_HIDDEN_SLOTS: readonly string[] = ['undertop', 'chest'];

/**
 * The slots worn under the clothes: an outfit with none of its own goes over what is worn. A hidden
 * one goes with the clothes, as there is no row to take off what it would keep.
 */
export const WARDROBE_UNDER_SLOTS: readonly string[] = ['undertop', 'underbottom'].filter(
  (slot) => !WARDROBE_HIDDEN_SLOTS.includes(slot),
);

// What is worn in the place of a hidden underwear top
const OVER_UNDERTOP = ['top', 'dress'];

/** A change of clothes with the hidden underwear top taken off from under what it puts on. */
export const wardrobeChange = (change: Record<string, string>): Record<string, string> =>
  WARDROBE_HIDDEN_SLOTS.includes('undertop') && OVER_UNDERTOP.some((slot) => change[slot])
    ? { undertop: '', ...change }
    : change;

// The word after the game of a source that is a piece of a body, not a set of clothes
const PIECES = ['body', 'feet', 'hands', 'fitted', 'head', 'chest'];

/**
 * Whether everything of a source together is an outfit to change into. Azur Promilia's clothes are
 * picked piece by piece only: made for its own bodies, a whole set of them has a wrong outline.
 */
export const isWardrobeOutfit = (source: string) =>
  !source.startsWith('azur_') &&
  (WHOLE_BODY.test(source) ||
    (!(source in SHARED_BODIES) && !PIECES.includes(source.split('_')[1])));

/**
 * Whether the clothes are worn on a base body of the character's own build. A build the set has
 * none for (the men) is dressed on another game's, which is a woman's.
 */
export const hasWardrobeBody = ({ bodyId }: HGRPWardrobe) =>
  bodyId !== undefined && bodyId in SHARED_BODIES;

/** Sources in the order of their groups, as a grouped list takes them. */
export const byWardrobeGroup = (a: string, b: string) => groupOf(a) - groupOf(b);

export const wardrobeSlotName = (slot: string): Text => SLOTS[slot] ?? untranslated(slot);

// Where each slot is listed, in order
const LAYOUT: WardrobeSlots = {
  whole: ['outfit', 'body'],
  head: ['face', 'hair', 'headwear', 'hood', 'neckwear'],
  upper: ['chest', 'undertop', 'top', 'dress', 'outer'],
  arms: ['sleeves', 'gloves', 'armAccessory', 'armGear', 'ring', 'hands'],
  lower: [
    ...['underbottom', 'bottoms', 'skirt', 'legwear', 'chaps', 'legAccessory', 'legArmor'],
    ...['shoes', 'feet'],
  ],
  extras: ['belt', 'sideArmor', 'harness', 'bag', 'cape', 'wings', 'ribbons', 'tail', 'prop'],
};

/** The slots named, in the sections they are listed in. */
export const wardrobeSlots = (slots: Iterable<string>) => layWardrobe(LAYOUT, slots);

// A character's complete body in its clothes, by the character's number or model
// (`azur_body_101010`, `wuwa_body_R2T1SanhuaMd10011`); a game's base bodies go by build
// (`azur_body_04`)
const WHOLE_BODY = /^(?:azur_body_\d{6}|wuwa_body_(?:R\d|NH)T\d.+)$/;
const DRESSED_BODY: Text = { en: 'whole body', zh: '整身' };

// A wuwa model's folder (`R2T1SanhuaMd10011`) by its character and, where it has one, number
const modelName = (word: string) =>
  word.replace(/^(?:R\d|NH)T\d(.+?)(?:Md(\d+))?$/, (_, name, number) =>
    number ? `${name} ${number}` : name,
  );

/** What an item is listed by: its source, and of a chest how far it stands out besides. */
export function wardrobeItemName({ chests }: HGRPWardrobe, id: string, source: string): Text {
  const name = wardrobeSourceName(source);
  const depth = chests.get(id)?.depth;
  if (depth === undefined) return name;
  const size = `${Math.round(depth * 1000)} mm`;
  return { en: `${name.en} · ${size}`, zh: `${name.zh} · ${size}` };
}

export function wardrobeSourceName(source: string): Text {
  if (source === SELF) return OWN;
  const shared = SHARED_BODIES[source];
  if (shared) return shared;
  const [prefix, ...words] = source.split('_');
  if (prefix === 'hgrp') {
    const folder = words.join('_');
    const character = hgrpStage.characters.find(({ label }) => label === folder);
    return character ? hgrpCharacterName(character) : untranslated(folder);
  }
  const game = GAMES[prefix];
  if (!game) return untranslated(source);
  const said = (word: string) =>
    word === 'body' && WHOLE_BODY.test(source) ? DRESSED_BODY : WORDS[word];
  const name = (locale: Locale) =>
    [game[locale], ...words.map((word) => said(word)?.[locale] ?? modelName(word))].join(' ');
  return { en: name('en'), zh: name('zh') };
}
