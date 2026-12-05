// The page's languages and the shape every user-facing string takes: a `Text` has one entry per
// locale, so a string missing in one language is a compile error rather than a gap on screen.
// Pure data, free of the page: stage modules label their tables with it.

export type Locale = 'en' | 'zh';

// `short` is what a compact language switch shows for the current choice
export const LOCALES: readonly { id: Locale; label: string; short: string }[] = [
  { id: 'en', label: 'English', short: 'EN' },
  { id: 'zh', label: '中文', short: '中' },
];

export type Text = Readonly<Record<Locale, string>>;

/** A name that is the same in every language: a user's own label, a file or folder name. */
export function untranslated(value: string): Text {
  return { en: value, zh: value };
}

/** A name as the game's tables give it (`cn` is the Simplified Chinese one). */
export function gameText(name: { en: string; cn: string }): Text {
  return { en: name.en, zh: name.cn };
}
