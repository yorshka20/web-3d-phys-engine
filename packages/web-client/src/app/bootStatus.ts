import { createStore } from 'zustand/vanilla';

/** How far the page is with opening its stage: the workbench is up before any of it is done. */
export interface BootStatus {
  // The renderer has put its first frame on screen
  renderer: boolean;
  // The asset set is open and its roster read (a stage without one: as soon as it runs)
  assets: boolean;
  // Why the stage will not open; empty while it may
  error: string;
}

export const bootStatus = createStore<BootStatus>()(() => ({
  renderer: false,
  assets: false,
  error: '',
}));

export const isBooted = ({ renderer, assets }: BootStatus): boolean => renderer && assets;
