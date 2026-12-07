// The React bindings of the workbench's stores. They live with the components so the stores
// themselves stay framework-free: the engine and stage import the stores, and an import of
// React there would put the whole React stack on the page's first load.

import { useStore } from 'zustand';
import { localeStore } from '../../i18n/locale';
import type { Locale, Text } from '../../i18n/text';
import { workbench, type WorkbenchState } from '../store';

/** Subscribes a component to one slice of the workbench; it re-renders when that slice changes. */
export function useWorkbench<T>(selector: (state: WorkbenchState) => T): T {
  return useStore(workbench, selector);
}

/** The current locale, re-rendering the component when it changes. */
export function useLocale(): Locale {
  return useStore(localeStore, (state) => state.locale);
}

/** Reads a `Text` in the current locale, re-rendering the component when it changes. */
export function useText(): (value: Text) => string {
  const locale = useLocale();
  return (value) => value[locale];
}
