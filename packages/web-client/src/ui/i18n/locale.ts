// The language the page shows: chosen once from the visitor's stored choice or browser languages,
// switched from the UI, remembered in localStorage and mirrored on <html lang>.

import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { type Locale, LOCALES, type Text } from './text';

const STORAGE_KEY = 'ui-locale';

const HTML_LANG: Record<Locale, string> = { en: 'en', zh: 'zh-CN' };

function isLocale(value: unknown): value is Locale {
  return LOCALES.some((locale) => locale.id === value);
}

function initialLocale(): Locale {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isLocale(stored)) return stored;
  } catch {
    // storage unavailable: fall through to the browser's languages
  }
  const preferred = navigator.languages?.length ? navigator.languages : [navigator.language];
  return preferred.some((language) => language?.toLowerCase().startsWith('zh')) ? 'zh' : 'en';
}

const localeStore = createStore<{ locale: Locale }>()(() => ({ locale: initialLocale() }));

document.documentElement.lang = HTML_LANG[localeStore.getState().locale];

export function getLocale(): Locale {
  return localeStore.getState().locale;
}

export function setLocale(locale: Locale): void {
  if (locale === getLocale()) return;
  localeStore.setState({ locale });
  document.documentElement.lang = HTML_LANG[locale];
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // storage unavailable: the choice lasts for the session
  }
}

/** The current locale, re-rendering the component when it changes. */
export function useLocale(): Locale {
  return useStore(localeStore, (state) => state.locale);
}

export function text(value: Text, locale: Locale = getLocale()): string {
  return value[locale];
}

/** Reads a `Text` in the current locale, re-rendering the component when it changes. */
export function useText(): (value: Text) => string {
  const locale = useLocale();
  return (value) => value[locale];
}
