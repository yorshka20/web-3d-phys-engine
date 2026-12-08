import { HGRP_TEXTURE_SLOTS } from './textures';

// The names of the debug view's indices (sceneSettings.debugView), in the order the debug
// fragments switch on them.

// Channel modes of the debug view, in the order the shader switches on
// (core/hgrp_debug.wgsl): single channels as grey, the raw rgb, or the R channel quantized to
// the _MetallicGlossMap plateaus (0 / ~0.4 / ~0.73 / 1.0 -> grey / green / blue / red).
export const HGRP_DEBUG_CHANNELS = ['R', 'G', 'B', 'A', 'RGB', 'plateau'] as const;

// Lighting terms of the term view, in the order core/hgrp_debug.wgsl switches on (index 0 = off)
export const HGRP_DEBUG_TERMS = [
  'off',
  'shadow',
  'occlusion',
  'diffuse',
  'specular',
  'ibl',
] as const;

// Texture slots of the material view: a slot's index is its index in the HGRP_TEXTURE_SLOTS
// registry, the same numbering the generated debug fragment uses for its cases (-1 = off).
export const HGRP_DEBUG_SLOTS: readonly string[] = Object.keys(HGRP_TEXTURE_SLOTS);
