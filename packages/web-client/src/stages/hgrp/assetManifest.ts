// The HGRP asset set is published apart from the app bundle and discovered at runtime from a
// manifest, so an unchanged file keeps its URL (and every cache of it) across app builds.
// Producers: the dev server plugin (web-client/hgrpAssets.ts) and the deploy tooling. This
// module is imported by both the browser and Node, so it must stay free of DOM and Vite APIs.

// What the engine knows about a clip before fetching it (scripts/hgrp/convert.mjs writes one
// index per clip folder)
export interface HGRPClipIndex {
  // `humanoid`: the body rides as muscle curves, solved against the playing character's Avatar
  clips: { name: string; duration: number; drivesBody: boolean; humanoid?: boolean }[];
}

export interface HGRPAssetManifest {
  // Asset path under the hgrp root (`laevat/textures/T_x.png`) -> URL, resolved against the
  // manifest's own URL
  files: Record<string, string>;
  // Clip folder (`pelica`, `_common/boy`) -> its index, inlined because the roster needs every
  // clip's duration before any clip is fetched
  clipIndexes: Record<string, HGRPClipIndex>;
}

// Every file the stage consumes, by kind; anything else under the hgrp root is not published.
// A character folder holds `<folder>.glb` (plus `widget.glb` for a prop on its own armature);
// shared body-type clip sets live under `_common/<bodyType>/clips/`.
export const HGRP_ASSET_KINDS = {
  model: /^[^/]+\/[^/]+\.glb$/,
  preset: /^[^/]+\/preset\.json$/,
  texture: /^[^/]+\/textures\/[^/]+\.png$/,
  avatar: /^[^/]+\/avatar\.json$/,
  avatarBinding: /^[^/]+\/avatar\.binding\.json$/,
  facial: /^[^/]+\/facial\.json$/,
  lighting: /^[^/]+\/lighting\.json$/,
  lightingBinding: /^[^/]+\/lighting\.binding\.json$/,
  clip: /^(?:_common\/)?[^/]+\/clips\/[^/]+\.glb$/,
} as const;

export const HGRP_CLIP_INDEX = /^(?:_common\/)?[^/]+\/clips\/index\.json$/;

export type HGRPAssetKind = keyof typeof HGRP_ASSET_KINDS;

export function hgrpAssetKind(path: string): HGRPAssetKind | undefined {
  for (const [kind, pattern] of Object.entries(HGRP_ASSET_KINDS)) {
    if (pattern.test(path)) return kind as HGRPAssetKind;
  }
  return undefined;
}

// The folder a clip belongs to: a character's (`pelica`) or a body-type set's (`_common/boy`)
export function hgrpClipFolderOf(path: string): string {
  return path.replace(/\/clips\/[^/]+$/, '');
}
