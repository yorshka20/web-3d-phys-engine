import { HGRP_TEXTURE_SLOTS } from '../../material/hgrp';
import { sceneEnvironment } from './sceneEnvironment';
import { sceneWeather } from './sceneWeather';

// Global scene presentation controls, mutated by stages and the calibration GUI
// (module-scoped singleton, same rule as tonemapSettings — pass-level state that belongs
// to no material or entity).
// Which anti-aliasing stages close the post chain (renderer renderTick): TAA accumulates
// jittered frames into a history, FXAA is a single-frame edge filter; both together softens
// most, none presents the tonemap output as is.
export type AntiAliasingMode = 'off' | 'fxaa' | 'taa' | 'taa+fxaa';

export const sceneSettings = {
  // The reference pipeline resolves with TAAU (renderpipeline.json m_desktopTAAUSettings: scale 1,
  // history 0.95 / 0.85 in motion), which reprojects characters by their motion vectors. Our TAA
  // has no velocity buffer, so an animated character smears through its history; FXAA is the
  // default until per-object motion vectors exist.
  antiAliasing: 'fxaa' as AntiAliasingMode,

  // Linear-light multiplier on the HDR scene color: a pre-exposure (_ExposureWithMiscParams.y),
  // which the forward pass multiplies into every stored pixel and whose value the export does not
  // carry. It therefore sits AHEAD of the bloom — the bloom thresholds exposed color, as URP's
  // prefilter reads the pre-exposed target — and the bloom and tonemap passes apply it wherever
  // they read the stored color (equivalent to the forward pass writing it, without touching every
  // material shader). The curve is a modified ACES fit, ACES_MODIFIED (passes/tonemap.wgsl), middle
  // grey 0.18 -> 0.10 display-linear; 2.0 puts the mid-tones where the previous Narkowicz curve had
  // them at 1.0 (its 0.4 and this curve's 0.8 both land near 0.54), so the lighting calibrated
  // against that curve carries over.
  exposure: 2.0,

  // Background of the HDR scene target, in LINEAR light — it runs through exposure x ACES
  // and the sRGB encode like every shaded pixel. Default black; showcase stages set a
  // bright studio grey so the character can be compared against reference renders.
  clearColor: [0, 0, 0] as [number, number, number],

  // The one directional key light the NPR shading reads (n.l, SDF threshold, spec half vector, rim
  // light side), uploaded once per frame in the group-3 SceneLighting uniform. Both are bound
  // per frame at run time and neither is in the export (guess ledger A1, hgrp-shading-model §10):
  // the direction defaults to `_CharacterParams11.xyz`, the character light the shader substitutes
  // for the scene light — 30° elevation, 30° to the character's left — with the x sign to be
  // confirmed against the converted model's handedness; the color and intensity
  // (`DirectionalLightCustomData1`) are calibrated against reference renders. Everything else the
  // lighting reads is a captured constant (HGRP_CHARACTER_GLOBALS), not a knob — except the
  // environment's level below, which the authored scenes take from the scene probe.
  //
  // The intensity is the term that carries the whole picture's level, and it is the only one that
  // lifts skin and cloth together: light(N) = P0.y (luma(Lc) + hemi(N) x ambient), and the skin
  // variant's hemisphere is a constant 0.725 (it reads the horizontal normal, hgrp-shading-model
  // §2) while cloth's runs to 2.0, so raising the ambient instead brightens up-facing cloth three
  // times as much as skin.
  lightDirection: [-0.433, 0.5, 0.75] as [number, number, number], // toward the light, world space
  lightColor: [1, 1, 1] as [number, number, number],
  lightIntensity: 1,
  // The environment's level: the ambient intensity the probe path yields — the scene probe's peak
  // irradiance x _EnvironmentGlobalParams0.x (hgrp-shading-model §1.4), scene-dependent and not in
  // the export. The baked environment (renderer/sceneEnvironment.ts) supplies the shape and color;
  // the shading scales it so this is the intensity, and the IBL reflects the same scaled
  // environment. The shader clamps it to [0, 1.5] for the diffuse ambient and to [0.5, 1.5] for the
  // IBL. At the ceiling the hemisphere term more than doubles light(N) from a side-facing to an
  // up-facing surface, which the reference frame's mid-grey quilted lining rules out.
  ambientIntensity: 0.5,

  // World units per metre of the authored world: the scale a stage lays its world out at. The
  // effect shaders' lengths are metres (core/hgrp_vfx_common.wgsl hgrp_vfx_units_per_metre).
  worldUnitsPerMetre: 1,

  // Seconds the group-0 time uniform reports instead of the wall clock, with a zero delta:
  // freezes time-driven shading (scrolling VFX) so a captured frame is reproducible.
  // undefined runs the real clock.
  shaderClock: undefined as number | undefined,

  // Character self-shadow (passes/CharacterShadowPass.ts). The character shading multiplies its
  // lighting ceiling by `_ScreenSpaceShadowMask.y`, so a character's own shadows — hair on the
  // face, a sleeve on an arm — enter through that term; the captured frame turns the
  // DIRECTIONAL shadow off for characters (`_CharacterParams1.z = 1`), so this is the only
  // shadow a character has.
  shadow: {
    enabled: true,
    // Offset of the lookup toward the light, in the light volume's normalized depth, against
    // surface acne; scaled up toward grazing incidence by the lookup's slope term
    depthBias: 0.0015,
    // Normal offset in shadow-map texels: walks the lookup off the surface it belongs to,
    // which removes the acne a flat depth bias cannot without detaching contact shadows
    normalBias: 1.5,
    // 0 leaves the shading unshadowed, 1 applies the map as sampled
    strength: 1,
  },

  // How much the bangs cover the brows and eyes they yield to (webGPU/hgrp/
  // HGRPHairUnderBrowStage.ts). The stencil yield leaves the brow and the iris fully in front of
  // the bangs, yet in the reference renders the strands read as a translucent veil over them
  // (Pelica, 2026-12-02); how that blend is made is not in the export, so this is a calibrated
  // knob, not a captured value (guess ledger J1). 0 = the bare yield, 1 = the bangs hide what they
  // cover.
  hairOverBrowOpacity: 0.5,

  // Material debug view (generated/hgrp_debug_<permutation>.wgsl): show one texture slot of
  // every HGRP material instead of its shading, so what each map controls can be seen on the
  // mesh. 'off' = shade normally. Materials whose permutation does not bind the slot show
  // magenta — that absence is information too.
  //
  // Frame debug views (renderer/passes/DebugViewPass.ts), for seeing what a knob does rather
  // than what a map holds — each presents one of the frame's intermediate textures in place
  // of the picture: 'bloom' a level of the bloom chain (bloomLevel; 0 is what the composite
  // adds), 'luminance' the exposed luminance as a heat ramp with a white contour where the
  // bloom threshold is crossed, 'stencil' the stencil groups one hue each, 'diff' the
  // difference against the frame it was switched on at, around mid grey and amplified by
  // diffGain (flat grey = unchanged, lighter/darker = a knob moved the level, tinted = it
  // moved the colour). The material view takes precedence while a slot is selected.
  //
  // The lighting term view (core/hgrp_debug.wgsl hgrp_debug_term_view) replaces each HGRP
  // pixel with one term of its shading — the character's shadow, the lighting ceiling, the
  // diffuse shade, the key light's specular or the IBL — scaled by termGain; it takes
  // precedence over the material view.
  debugView: {
    slot: 'off' as string,
    channel: 'plateau' as HGRPDebugChannel,
    term: 'off' as HGRPDebugTerm,
    termGain: 1,
    // Leaves the OverlayShadow shells out of the frame, to see what they contribute
    hideShadowShells: false,
    view: 'off' as DebugViewMode,
    bloomLevel: 0,
    diffGain: 8,
  },
};

export const DEBUG_VIEW_MODES = ['off', 'bloom', 'luminance', 'stencil', 'diff'] as const;
export type DebugViewMode = (typeof DEBUG_VIEW_MODES)[number];
// What the debug view pass shows this frame: the material view when a slot is selected, else
// the frame view; 'off' means the production chain presents
export type ActiveDebugView = DebugViewMode | 'material';

// Channel modes of the debug view, in the order the shader switches on
// (core/hgrp_debug.wgsl): single channels as grey, the raw rgb, or the R channel quantized to
// the _MetallicGlossMap plateaus (0 / ~0.4 / ~0.73 / 1.0 -> grey / green / blue / red).
export const HGRP_DEBUG_CHANNELS = ['R', 'G', 'B', 'A', 'RGB', 'plateau'] as const;
export type HGRPDebugChannel = (typeof HGRP_DEBUG_CHANNELS)[number];

// Lighting terms of the term view, in the order core/hgrp_debug.wgsl switches on (index 0 = off)
export const HGRP_DEBUG_TERMS = [
  'off',
  'shadow',
  'occlusion',
  'diffuse',
  'specular',
  'ibl',
] as const;
export type HGRPDebugTerm = (typeof HGRP_DEBUG_TERMS)[number];

// Slot ids the debug view switches on: the slot's index in the HGRP_TEXTURE_SLOTS registry,
// the same numbering the generated debug fragment uses for its cases.
export const HGRP_DEBUG_SLOT_NAMES = ['off', ...Object.keys(HGRP_TEXTURE_SLOTS)] as const;

export const MATERIAL_DEBUG_VIEW_BYTE_SIZE = 16;

export function packMaterialDebugView(out: Float32Array = new Float32Array(4)): Float32Array {
  const slotIndex = Object.keys(HGRP_TEXTURE_SLOTS).indexOf(sceneSettings.debugView.slot);
  out[0] = slotIndex;
  out[1] = HGRP_DEBUG_CHANNELS.indexOf(sceneSettings.debugView.channel);
  out[2] = HGRP_DEBUG_TERMS.indexOf(sceneSettings.debugView.term);
  out[3] = sceneSettings.debugView.termGain;
  return out;
}

export function isMaterialDebugViewOn(): boolean {
  return (
    sceneSettings.debugView.slot in HGRP_TEXTURE_SLOTS || sceneSettings.debugView.term !== 'off'
  );
}

export function activeDebugView(): ActiveDebugView {
  return isMaterialDebugViewOn() ? 'material' : sceneSettings.debugView.view;
}

// Engine globals of the character shader, as captured from a reference frame (learnings
// hgrp-shading-model §0, table of `_CharacterParams*`). Constants, not knobs: the shading formulas
// in lighting/hgrp_npr.wgsl read them by these names, and a value here changes only when a capture
// says so. The environment is not here: in the authored scenes it comes from the scene's irradiance
// volume and character cubemap, which the engine bakes from its own environment source
// (renderer/sceneEnvironment.ts); the level is the ambientIntensity knob.
export const HGRP_CHARACTER_GLOBALS = {
  // _CharacterParams0: (unread, lighting multiplier, shadow multiplier, IBL multiplier)
  characterParams0: [0, 0.9, 0.8, 0.8],
  // _CharacterParams6 / _CharacterParams7: hemisphere axis; bias, scale, floor
  hemiAxis: [0, 1, 0],
  hemiParams: [0.15, 1.5, 0.5],
  // _CharacterParams11.w: added to n.l before the ramp lookup
  rampBias: -0.4,
} as const;

// SceneLighting uniform block (core/uniforms.wgsl): six vec4s, the shadow map's light
// view-projection (a mat4), two shadow parameter rows and the frame row, in struct order.
export const SCENE_LIGHTING_BYTE_SIZE = 208;

export function packSceneLighting(
  out: Float32Array = new Float32Array(SCENE_LIGHTING_BYTE_SIZE / 4),
  lightCount = 0,
  shadow?: {
    lightViewProj: ArrayLike<number>;
    params: readonly [number, number, number, number];
    lookupOffsets: readonly [number, number];
  },
  ditherFrame = 0,
): Float32Array {
  const g = HGRP_CHARACTER_GLOBALS;
  const [dx, dy, dz] = sceneSettings.lightDirection;
  const len = Math.hypot(dx, dy, dz) || 1;
  out.set([dx / len, dy / len, dz / len, g.rampBias], 0);
  for (let i = 0; i < 3; i++) {
    out[4 + i] = sceneSettings.lightColor[i] * sceneSettings.lightIntensity;
  }
  out[7] = sceneSettings.ambientIntensity;
  out.set(g.characterParams0, 8);
  out.set(g.hemiAxis, 12);
  out.set(g.hemiParams, 16);
  const yaw = (sceneEnvironment.yaw * Math.PI) / 180;
  out.set([Math.cos(yaw), Math.sin(yaw), sceneSettings.exposure, lightCount], 20);
  if (shadow) {
    out.set(shadow.lightViewProj as ArrayLike<number>, 24);
    out.set(shadow.params, 40);
    out.set([...shadow.lookupOffsets, 0, 0], 44);
  } else {
    out.fill(0, 24, 48);
  }
  out.set([ditherFrame, sceneWeather.textureTiling, sceneSettings.worldUnitsPerMetre, 0], 48);
  return out;
}
