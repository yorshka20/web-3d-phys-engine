// The character's Animator controller as scripts/hgrp/convert.mjs writes it (`animator.json`):
// every state that plays a clip, and what each mounted prop's own Animator plays in the state
// of the same path. The client plays one state hash on the character's Animator and on every
// prop's; a prop clip is its own animation on the prop's own clock, attached to the character
// model as `props/<mount>/<clip>` (clips/props/<mount>/<clip>.glb).
export const HGRP_ANIMATOR_SCHEMA_VERSION = 1;

export interface HGRPAnimatorFile {
  schemaVersion: typeof HGRP_ANIMATOR_SCHEMA_VERSION;
  // The state Character Info opens in (the overview entrance), by full path
  entry: string | null;
  parameters: { name: string; hash: number; type: string; default: number | boolean }[];
  states: {
    path: string;
    clip: string;
    loop: boolean;
    speed: number;
    // The exit-time transition the state leaves by when it ends on its own
    next?: {
      state: string;
      exitTime: number;
      duration: number;
      fixedDuration: boolean;
      offset: number;
    };
    // The prop Animators that have a state of this path; `clip` null where it plays none
    props: { mount: string; clip: string | null; loop: boolean; speed: number }[];
  }[];
}
