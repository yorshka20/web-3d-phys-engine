import { AlphaMode, BaseMaterial, FaceCulling, TransparentBlendMode } from '../types';
import {
  HGRP_SHADER_ID_BY_VARIANT,
  HGRPDroppedSubsystem,
  HGRPPermutation,
  hgrpPermutationShaderId,
  hgrpResolvePermutation,
} from './permutation';
import type { HGRPSamplerState } from './textures';

// The HGRP (HypergryphRenderPipeline) material family reproduces the CharacterNPR shader
// variants from ripped Unity material data. Parameter and texture-slot names mirror the HGRP
// property names verbatim so preset values load without translation.

export type HGRPShaderVariant =
  | 'CharacterNPR'
  | 'CharacterNPR_Skin'
  | 'CharacterNPR_Hair'
  | 'CharacterNPR_Eye'
  | 'CharacterNPR_VFX'
  | 'CharacterNPR_OverlayShadow'
  // HGRP/Effect/VFXBaseV2: the general effect shader of weapons, skills and scene effects
  | 'VFXBaseV2'
  // HGRP/Effect/VFXIce: unlit ice crystals (parallax-masked color, normal-mapped rim)
  | 'VFXIce'
  // HGRP/Effect/VFXRefract and VFXRadialBlur: the distortion shaders, which redraw the scene
  // color they sample (hgrpRenderPhase)
  | 'VFXRefract'
  | 'VFXRadialBlur'
  // HGRP/Effect/VFXDitherAlpha and HGRP/LitEffect: effect shaders whose color pass writes the
  // GBuffer, drawn here through the deferred Default Lit model (lighting/hgrp_default_lit.wgsl)
  | 'VFXDitherAlpha'
  | 'LitEffect'
  // HGRP/Effect/VFXDitherAlphaNoLighting: VFXDitherAlpha's dithered cut under an unlit forward
  // color pass, on the same uniform block
  | 'VFXDitherAlphaNoLighting'
  // HGRP/Effect/VFXAdvance: the effect shader of the entity render VFX overlays drawn over a
  // character's own meshes
  | 'VFXAdvance'
  // HGRP/Effect/VFXCaptureMesh: the afterimage ghosts (EntityVFXAfterImageController) — the
  // VFXAdvance shading core under its own property set
  | 'VFXCaptureMesh'
  // HGRP/Effect/VFXWater: a premultiplied transparent surface lit by its own forward model
  | 'VFXWater'
  // HGRP/Effect/VFXCharacterOutline and VFXCharacterGrowing: unlit entity render VFX overlays
  // on a character's meshes — a tinted inverted hull, and a lit band at a moving cut-off plane
  | 'VFXCharacterOutline'
  | 'VFXCharacterGrowing'
  // HGRP/Foliage/Leaf: alpha-tested two-sided leaves (the scene foliage, and the flowers some
  // effects hold), drawn through the deferred "Two sided foliage" model
  | 'Leaf';

// The shader id vocabulary (base id per variant, permutation suffix) lives in permutation.ts.

// Shape of preset.json produced by scripts/hgrp/material-preset.mjs (schemaVersion 1).
export interface HGRPPresetMaterial {
  shader: string; // e.g. 'HGRP/CharacterNPR_Skin'
  textures: Record<string, string>; // HGRP slot name -> texture filename
  // HGRP slot name -> the slot's texture's own sampler state (Texture2D m_TextureSettings)
  samplers?: Record<string, HGRPSamplerState>;
  floats: Record<string, number>;
  ints: Record<string, number>;
  colors: Record<string, number[]>; // rgba tuples
  // The material object's own render state as the export carries it: the shader keywords the
  // game compiles in, its custom render queue, the passes it disables and its tag map. Carried
  // for the record — the engine derives the same facts from the gates and _SurfaceType.
  keywords?: string[];
  renderQueue?: number;
  disabledPasses?: string[];
  tags?: Record<string, string>;
}

// Per-character switches that decide whether an optional material layer is drawn at all.
// They belong to the character, not the scene: two characters in one frame can differ.
export interface HGRPCharacterFlags {
  // The game renders a character's max-potential effect (Laevatian's glow ring) only once
  // that potential is unlocked, so those materials load disabled unless this is set.
  maxPotential?: boolean;
}

// Which flag, if any, gates a material. The export carries no per-renderer state, and the
// effect shader (CharacterNPR_VFX) is also what a character's permanent energy parts use —
// jsspsi's wings and tail fin — so the variant cannot be the gate; the max-potential materials
// are the ones the game names `toppotential`. Single source for both the load-time decision
// and the calibration UI's toggle (HGRPMaterialDescriptor.gate).
export function hgrpOptionalLayerFlag(materialName: string): keyof HGRPCharacterFlags | undefined {
  return /toppotential/i.test(materialName) ? 'maxPotential' : undefined;
}

// Shaders whose materials load but are never drawn, each with why the game shows nothing
// for them. Any other unknown shader falls back to CharacterNPR, which draws an untextured
// surface — for these that is a white shape over the character.
const HGRP_UNDRAWN_SHADERS: Readonly<Record<string, string>> = {
  // The pipeline's own default material, which the export reports on the effect-overlay copies
  // of a character's meshes (jsspsi's `vfxpart_*`: the horns, wings and fin duplicated for a
  // runtime effect) — the game assigns their real material at run time, from data the export
  // does not carry. Drawn as anything they would be a white film over the authored meshes.
  'HGRP/Lit':
    'the pipeline default material — an effect part whose material the game assigns at run time',
  // One pass, `Blend Zero One`: it never writes color, only depth (and that only with _ZWrite,
  // which the one material using it — lastrite's skill mesh — leaves at 0).
  'HGRP/Effect/VFXTransparentDepthOnly': 'a depth-only effect shader that writes no color',
};

// The property a variant's pass reads its ZWrite state from (VFXIce: `ZWrite [_VFXIceZWrite]`).
const HGRP_DEPTH_WRITE_PROPERTY: Partial<Record<HGRPShaderVariant, string>> = {
  VFXIce: '_VFXIceZWrite',
};

export function hgrpDepthWriteProperty(variant: HGRPShaderVariant): string {
  return HGRP_DEPTH_WRITE_PROPERTY[variant] ?? '_ZWrite';
}

// The variants whose game shader has a SHADOWCASTER pass: the character shaders. No effect
// shader has one (vfxbasev2, vfxice, the distortion shaders: ForwardOnly / Distortion only),
// so an opaque effect mesh casts nothing however it is drawn.
const HGRP_SHADOW_CASTER_VARIANTS: ReadonlySet<HGRPShaderVariant> = new Set<HGRPShaderVariant>([
  'CharacterNPR',
  'CharacterNPR_Skin',
  'CharacterNPR_Hair',
  'CharacterNPR_Eye',
]);

export function hgrpVariantCastsShadow(variant: HGRPShaderVariant): boolean {
  return HGRP_SHADOW_CASTER_VARIANTS.has(variant);
}

// Where in the frame a material draws, after the game's pass structure
// (HG.Rendering.Runtime HGRenderPathDefaultDeferred: TransparentPass, then DistortionPass).
// 'distortion': a shader whose only pass is LightMode "Distortion" — it draws after the whole
// transparent queue, over the scene color it samples, and that sampled copy is taken once
// before the first distortion draw (DistortionPassConstructor), so distortion draws never see
// each other. 'afterDistortion': a transparent material that sets
// _RenderTransparentAfterDistortion, drawn in the pass's transparentAfterDistortion list, over
// the distorted image and out of its reach. 'main': every other material, in the forward walk.
export type HGRPRenderPhase = 'main' | 'distortion' | 'afterDistortion';

const HGRP_DISTORTION_VARIANTS: ReadonlySet<string> = new Set(['VFXRefract', 'VFXRadialBlur']);

export function hgrpRenderPhase(material: HGRPMaterialDescriptor): HGRPRenderPhase {
  if (HGRP_DISTORTION_VARIANTS.has(material.variant)) {
    return 'distortion';
  }
  return material.alphaMode === 'blend' && material.floats._RenderTransparentAfterDistortion === 1
    ? 'afterDistortion'
    : 'main';
}

// Why the game shows nothing for a shader's materials, when it is one of those.
export function hgrpUndrawnReason(shader: string): string | undefined {
  return HGRP_UNDRAWN_SHADERS[shader];
}

// The family variant implementing a preset's shader (`HGRP/Effect/VFXBaseV2` -> VFXBaseV2),
// undefined for a shader the family does not implement.
export function hgrpVariantForShader(shader: string): HGRPShaderVariant | undefined {
  const name = shader.split('/').pop();
  return name && name in HGRP_SHADER_ID_BY_VARIANT ? (name as HGRPShaderVariant) : undefined;
}

export interface HGRPPreset {
  schemaVersion: number;
  character: string;
  materials: Record<string, HGRPPresetMaterial>;
}

// Unity BlendMode enum values that survive in the preset: 1 = One, 5 = SrcAlpha,
// 10 = OneMinusSrcAlpha. One / One adds (VFXCharacterOutline). The engine's generic 'blend' alphaMode means straight alpha
// (SrcAlpha/OneMinusSrcAlpha); the effect shaders ask for One/OneMinusSrcAlpha, i.e.
// premultiplied, which darkens by an extra factor of alpha if rendered as straight. The
// overlay-shadow shells (Blend Zero SrcColor) multiply; their material JSON did not survive
// the rip, so that mode is assigned by the default-fill factory, never derived from a preset.
export type HGRPBlendMode = TransparentBlendMode;

const UNITY_BLEND_ZERO = 0;
const UNITY_BLEND_ONE = 1;
const UNITY_BLEND_DST_COLOR = 2;
const UNITY_BLEND_ONE_MINUS_SRC_ALPHA = 10;

// VFXBaseV2's multiply mode (_BlendMode 2) sets DstColor / Zero: dst × src, the same product
// as the shells' Zero / SrcColor.
export function hgrpBlendMode(floats: Record<string, number>): HGRPBlendMode {
  if (
    floats._SrcBlend === UNITY_BLEND_ONE &&
    floats._DstBlend === UNITY_BLEND_ONE_MINUS_SRC_ALPHA
  ) {
    return 'premultiplied';
  }
  if (floats._SrcBlend === UNITY_BLEND_DST_COLOR && floats._DstBlend === UNITY_BLEND_ZERO) {
    return 'multiply';
  }
  if (floats._SrcBlend === UNITY_BLEND_ONE && floats._DstBlend === UNITY_BLEND_ONE) {
    return 'additive';
  }
  return 'straight';
}

// Unity's CullMode values. The character shaders keep the state in _Cull, the effect shaders
// (CharacterNPR_VFX included) in _CullMode — whose inspector enum labels 1 "Back" and 2
// "Front", but the value reaches the pass's `Cull` state unchanged, so 2 culls back faces like everywhere else. Unset is Back.
const UNITY_CULL_MODES: readonly FaceCulling[] = ['none', 'front', 'back'];

export function unityFaceCulling(value: number | undefined): FaceCulling {
  return (value !== undefined && UNITY_CULL_MODES[value]) || 'back';
}

const HGRP_CULL_MODE_VARIANTS: ReadonlySet<HGRPShaderVariant> = new Set<HGRPShaderVariant>([
  'CharacterNPR_VFX',
  'VFXBaseV2',
  'VFXAdvance',
  'VFXCaptureMesh',
  'VFXIce',
  'VFXRefract',
  'VFXRadialBlur',
  'VFXDitherAlpha',
  'VFXDitherAlphaNoLighting',
  'LitEffect',
  'VFXWater',
  'VFXCharacterOutline',
  'VFXCharacterGrowing',
  'Leaf',
]);

function hgrpFaceCulling(variant: HGRPShaderVariant, floats: Record<string, number>): FaceCulling {
  return unityFaceCulling(HGRP_CULL_MODE_VARIANTS.has(variant) ? floats._CullMode : floats._Cull);
}

// The game's stencil choreography (hgrp-decompiled-formulas.md §5), transplanted from its
// depth prepass into the forward pass's opaque walk, which DrawListBuilder orders the same way.
// 'stamp': every opaque material's main draw writes its group, always, replacing — the eye
// materials _PreZStencilRefOption (52, "Draw Over Hair", carries bit 16; 36 is off), cloth,
// skin and the hair body 36 — so a surface in front of a brow takes its pixels back.
// 'hairYield': the hair strands inside the brow cut-out (_HairBrowMask, drawn by
// HGRPHairUnderBrowStage after the opaque walk with _HairStencilRef: 36 = "On", 52 turns the
// yield off) draw only where bit 16 is clear, so the brow shows through the bangs but never
// through the face, and never through hair the mask leaves white. 'gate': the overlay-shadow
// shells read the result — _ShadowOverIris 20 draws only over eye pixels (bits 16 + 4), 4 only
// over the rest of the character. 'none': the pass default (blend materials, the outline hulls
// of non-hair materials).
export type HGRPStencilRole = 'none' | 'stamp' | 'hairYield' | 'gate';

export const HGRP_STENCIL_EYE_BIT = 16;
export const HGRP_STENCIL_GATE_MASK = 20;
const HGRP_STENCIL_BODY_REF = 36;
const HGRP_STENCIL_SHELL_OVER_BODY = 4;

// Role of a material's main draw (the under-brow strands are a second draw, see
// hgrpHairYieldRef).
export function hgrpStencilRole(material: HGRPMaterialDescriptor): HGRPStencilRole {
  if (material.variant === 'CharacterNPR_OverlayShadow') {
    return 'gate';
  }
  return material.alphaMode === 'blend' ? 'none' : 'stamp';
}

// The stencil reference a material's main draw runs with, for its role above.
export function hgrpStencilRef(material: HGRPMaterialDescriptor): number {
  switch (hgrpStencilRole(material)) {
    case 'gate':
      return material.floats._ShadowOverIris ?? HGRP_STENCIL_SHELL_OVER_BODY;
    case 'stamp':
      return material.floats._PreZStencilRefOption ?? HGRP_STENCIL_BODY_REF;
    default:
      return 0;
  }
}

// The reference of the hair's under-brow draw ('hairYield'): with bit 16 clear (36) the test
// passes only where no eye stamp is; with 52 it always passes and the yield is off.
export function hgrpHairYieldRef(material: HGRPMaterialDescriptor): number {
  return material.floats._HairStencilRef ?? HGRP_STENCIL_BODY_REF;
}

// Which eye-region surface a CharacterNPR_Eye material is. The two share one shader in the
// game and the rip carries no explicit tag; the engine needs the distinction because the iris
// card sits behind the eye-white and is drawn through it (HGRPEyeOverlayStage) and shades
// unlit, while the brow is a regular opaque surface that shows through the bangs.
export type HGRPEyeLayer = 'iris' | 'brow';

// Derivation rule: the catchlight (_EyeHighLight) is the only Eye-variant feature that is
// definitionally an eyeball feature — a brow can legitimately carry a matcap, a shadow LUT or
// a ramp, so none of those is an identity. No render-state key separates the two either: both
// sit in the _PreZStencilRefOption 52 show-through group (_AlphaDstBlend differs, 0 vs 10, but
// its semantics did not survive the rip). Holds for both ripped characters (2026-09-02).
export function hgrpEyeLayer(
  variant: HGRPShaderVariant,
  floats: Record<string, number>,
): HGRPEyeLayer | undefined {
  if (variant !== 'CharacterNPR_Eye') {
    return undefined;
  }
  return floats._EyeHighLight === 1 ? 'iris' : 'brow';
}

export interface HGRPMaterialDescriptor extends BaseMaterial {
  materialType: 'hgrp';
  materialKey: string; // hgrp_<character>_<materialName>
  materialName: string; // glb material name == preset key (the join key)
  variant: HGRPShaderVariant;
  textures: Record<string, string>; // HGRP slot name -> registered texture assetId
  samplers: Record<string, HGRPSamplerState>; // HGRP slot name -> its texture's sampler state
  floats: Record<string, number>; // HGRP float params, names verbatim
  colors: Record<string, [number, number, number, number]>;
  alphaMode: AlphaMode;
  alphaCutoff: number;
  cullMode: FaceCulling;
  blendMode: HGRPBlendMode;
  // Resolved once at load (hgrpEyeLayer); the draw lists and the shader read this role, never
  // a feature flag or a texture's presence, to tell the iris from the brow.
  eyeLayer?: HGRPEyeLayer;
  // The static subsystems this material enables (permutation.ts). customShaderId is its
  // serialization; both are written together by hgrpRefreshPermutation (and, for a material
  // under an entity VFX, hgrpApplyMaterialOverride) and nowhere else, so
  // the draw lists, the binder and the pipeline key never disagree about what is on.
  permutation: HGRPPermutation;
  // Shader keywords switched on beside the preset's gates — the ones no material property
  // toggles, which an entity effect's material override enables (VFX_CHARACTER_DISSOLVE).
  keywords?: readonly string[];
  // False keeps the material out of the draw lists entirely (see HGRPCharacterFlags). The
  // draw list reads this boolean and nothing else — it must never test a character or
  // material name to decide what to draw.
  enabled: boolean;
  // The character flag that switches this material, resolved at load (hgrpOptionalLayerFlag);
  // undefined for a material that is always drawn.
  gate?: keyof HGRPCharacterFlags;
  // Skin-joint index (palette order) whose posed frame is this material's object space, or
  // undefined for the model's own frame. The face shader reads the light and the camera in
  // object space (SDF mirror and yaw, highlight offset; formulas §2), and in the game that
  // space is the face renderer's root bone — Unity's unity_ObjectToWorld of a skinned mesh is
  // its root bone's matrix — so the SDF turns with the head. Resolved at load by
  // hgrpResolveObjectFrame; the shader composes the model matrix with that joint's palette
  // entry (lighting/hgrp_npr.wgsl hgrp_object_to_world).
  objectFrameJoint?: number;
}

// The head bone every ripped character carries (Biped naming; the face sub-joints hang under
// it), which is the object frame of the materials that shade through the SDF face shadow.
export const HGRP_OBJECT_FRAME_JOINT = 'Bip001_Head';

// Give a material the object frame its shading expects: the SDF face shadow wants the head,
// and so do hair — its strands run along the object-space up and its lobes fade with the
// object-space view direction (formulas §3) — and the eye, whose ramp reads the light flattened
// to the object's horizontal plane (§4); hair and eye meshes hang under the head bone.
// `jointNames` is the skin's joint list in palette order. A skin without the bone leaves the
// model frame in place — and says so, since a body-frame SDF shows a seam wherever the head
// turns.
export function hgrpResolveObjectFrame(
  material: HGRPMaterialDescriptor,
  jointNames: readonly string[],
): void {
  const wantsHead =
    material.permutation.enabled.includes('sdf') ||
    material.variant === 'CharacterNPR_Hair' ||
    material.variant === 'CharacterNPR_Eye';
  if (!wantsHead) {
    return;
  }
  const joint = jointNames.indexOf(HGRP_OBJECT_FRAME_JOINT);
  if (joint < 0) {
    console.warn(
      `[hgrp] ${material.materialName}: skin has no ${HGRP_OBJECT_FRAME_JOINT} joint, the SDF ` +
        'face shadow stays in the model frame',
    );
    return;
  }
  material.objectFrameJoint = joint;
}

/**
 * A preset's texture file (by filename, as preset.json names it) to the texture asset it is
 * registered as — the URL the file is served from, so every material referencing one file binds
 * one texture, whoever owns the material; undefined when the file is not published.
 */
export type HGRPTextureResolver = (filename: string) => string | undefined;

export function hgrpMaterialKey(character: string, materialName: string): string {
  return `hgrp_${character}_${materialName}`;
}

// A gate on without its texture leaves the subsystem off (permutation.ts); said out loud, since
// the alternative — shading with a placeholder texture — looks like a correct render.
function warnDroppedSubsystems(materialName: string, dropped: HGRPDroppedSubsystem[]): void {
  if (dropped.length === 0) {
    return;
  }
  const detail = dropped
    .map((entry) => `${entry.subsystem} (${entry.gate} on, no ${entry.missing.join('/')})`)
    .join(', ');
  console.warn(`[hgrp] ${materialName}: gates on without their textures, left off: ${detail}`);
}

// Re-resolve the permutation from the descriptor's current floats and textures. The load-time
// factories call it once; the calibration GUI calls it after flipping a static gate, which
// then resolves to another permutation — a new shader module and pipeline on first draw.
export function hgrpRefreshPermutation(material: HGRPMaterialDescriptor): void {
  const { permutation, dropped } = hgrpResolvePermutation(
    material.variant,
    material.floats,
    material.textures,
    material.keywords,
  );
  material.permutation = permutation;
  material.customShaderId = hgrpPermutationShaderId(permutation);
  warnDroppedSubsystems(material.materialName, dropped);
}

export function createHGRPMaterialFromPreset(
  character: string,
  materialName: string,
  preset: HGRPPresetMaterial,
  textureId: HGRPTextureResolver,
  flags: HGRPCharacterFlags = {},
): HGRPMaterialDescriptor {
  const floats = preset.floats;

  // A file that is not published leaves its slot empty, which switches its subsystem off
  const textures: Record<string, string> = {};
  const samplers: Record<string, HGRPSamplerState> = {};
  for (const [slot, filename] of Object.entries(preset.textures)) {
    const id = textureId(filename);
    if (id === undefined) continue;
    textures[slot] = id;
    const sampler = preset.samplers?.[slot];
    if (sampler) {
      const { wrapU, wrapV, filterMode, aniso } = sampler;
      samplers[slot] = { wrapU, wrapV, filterMode, aniso };
    }
  }

  const colors: Record<string, [number, number, number, number]> = {};
  for (const [name, rgba] of Object.entries(preset.colors)) {
    colors[name] = [rgba[0] ?? 1, rgba[1] ?? 1, rgba[2] ?? 1, rgba[3] ?? 1];
  }

  // An unimplemented HGRP variant (Laevatian carries HGRP/CharacterNPR_VFX) still renders,
  // through the generic CharacterNPR model — with the wrong shading and none of its own
  // parameter vocabulary. Silence would make that indistinguishable from a correct render,
  // which is the same failure mode as a missing texture quietly resolving to white.
  const knownVariant = hgrpVariantForShader(preset.shader);
  const undrawnReason = hgrpUndrawnReason(preset.shader);
  if (undrawnReason !== undefined) {
    console.log(`[hgrp] ${materialName}: ${preset.shader} is ${undrawnReason}; not drawn`);
  } else if (!knownVariant) {
    console.warn(
      `[hgrp] ${materialName}: shader "${preset.shader}" has no variant implementation, ` +
        'falling back to CharacterNPR — shading will be wrong for this material',
    );
  }
  const variant: HGRPShaderVariant = knownVariant ?? 'CharacterNPR';
  const gateFlag = hgrpOptionalLayerFlag(materialName);

  // Unity material semantics: _SurfaceType 1 = transparent, _Cull 0 = two-sided (2 =
  // back-face culling). Cutout has TWO gates in HGRP: _AlphaClip and _EnableAlphaTest
  // (Pelica's cloth_01 uses only the latter — audited 2026-09-01, all-materials _AlphaClip
  // is 0). The glb's own alphaMode/doubleSided are export artifacts of the FBX->glTF
  // conversion — the preset is authoritative. The overlay-shadow shells are the exception:
  // their shader fixes Blend Zero SrcColor and the transparent queue itself, so a shell
  // material carries neither _SurfaceType nor blend factors.
  const overlayShadow = variant === 'CharacterNPR_OverlayShadow';
  const alphaMode: AlphaMode = overlayShadow
    ? 'blend'
    : floats._SurfaceType === 1
      ? 'blend'
      : floats._AlphaClip === 1 || floats._EnableAlphaTest === 1
        ? 'mask'
        : 'opaque';

  const material: HGRPMaterialDescriptor = {
    materialType: 'hgrp',
    customShaderId: HGRP_SHADER_ID_BY_VARIANT[variant],
    materialKey: hgrpMaterialKey(character, materialName),
    materialName,
    variant,
    textures,
    samplers,
    floats: { ...floats, ...preset.ints },
    colors,
    alphaMode,
    alphaCutoff: floats._AlphaClipThreshold ?? 0.5,
    cullMode: hgrpFaceCulling(variant, floats),
    blendMode: overlayShadow ? 'multiply' : hgrpBlendMode(floats),
    eyeLayer: hgrpEyeLayer(variant, floats),
    permutation: { variant, enabled: [] },
    enabled: undrawnReason === undefined && (gateFlag === undefined || flags[gateFlag] === true),
    gate: gateFlag,
  };
  hgrpRefreshPermutation(material);
  return material;
}

// The shared shadow shells every character's glb carries under these material names, for a
// preset that lacks them (the first rip exported no common materials; the 2026-09 export
// carries them, and a preset entry always wins): what the game's OverlayShadow shader would
// read for them. The masks are the two 32x32 vertical R-gradients that ship in
// every character's texture folder (param ledger, "新证据"); the stencil gate is the shader's
// _ShadowOverIris enum — 20 = only over the iris and brow, 4 = only over the rest of the
// character. _BaseColor is the one value the rip does not carry: a muted cool-grey shadow
// tint, calibrated in the GUI (guess ledger G9) — an sRGB picker value like every stored
// color, decoded at pack time (linear 0.6 / 0.55 / 0.62).
interface HGRPCommonShell {
  mask: string;
  shadowOverIris: 4 | 20;
  baseColor: [number, number, number, number];
}

export const HGRP_COMMON_SHELLS: Readonly<Record<string, HGRPCommonShell>> = {
  M_eyewhiteshadow_common_01: {
    mask: 'T_actor_common_eyeshadow_01_M.png',
    shadowOverIris: 20,
    baseColor: [0.797, 0.766, 0.809, 1],
  },
  M_hairshadow_common_01: {
    mask: 'T_actor_common_hairshadow_01_M.png',
    shadowOverIris: 4,
    baseColor: [0.797, 0.766, 0.809, 1],
  },
};

// glb materials with no preset entry. The known shadow shells become OverlayShadow materials —
// unlit multiply layers reading their gradient mask as density (materials/HGRPOverlayShadow.wgsl)
// — when the character's texture folder has the mask (`textureId` resolves it); any
// other unmatched material gets a translucent dark CharacterNPR fill, so the gap shows instead
// of rendering as an opaque grey slab.
export function createDefaultHGRPMaterial(
  character: string,
  materialName: string,
  textureId: HGRPTextureResolver,
): HGRPMaterialDescriptor {
  const shell = HGRP_COMMON_SHELLS[materialName];
  const mask = shell && textureId(shell.mask);
  const material: HGRPMaterialDescriptor =
    shell && mask !== undefined
      ? {
          materialType: 'hgrp',
          customShaderId: HGRP_SHADER_ID_BY_VARIANT.CharacterNPR_OverlayShadow,
          materialKey: hgrpMaterialKey(character, materialName),
          materialName,
          variant: 'CharacterNPR_OverlayShadow',
          textures: { _BaseMap: mask },
          samplers: {},
          // Gray-as-alpha: the masks carry their gradient in R alone (G = B = A = 1)
          floats: { _UseGrayAsAlpha: 1, _ShadowOverIris: shell.shadowOverIris },
          colors: { _BaseColor: [...shell.baseColor] },
          alphaMode: 'blend',
          alphaCutoff: 0.5,
          cullMode: 'back',
          blendMode: 'multiply',
          permutation: { variant: 'CharacterNPR_OverlayShadow', enabled: [] },
          enabled: true,
        }
      : {
          materialType: 'hgrp',
          customShaderId: HGRP_SHADER_ID_BY_VARIANT.CharacterNPR,
          materialKey: hgrpMaterialKey(character, materialName),
          materialName,
          variant: 'CharacterNPR',
          textures: {},
          samplers: {},
          // Explicit shadow params so the fill still shades instead of rendering unlit
          floats: { _ShadowColorBrightness: 0.5, _ShadowColorSaturation: 1 },
          colors: { _BaseColor: [0.12, 0.15, 0.25, 0.15] },
          alphaMode: 'blend',
          alphaCutoff: 0.5,
          cullMode: 'back',
          blendMode: 'straight',
          permutation: { variant: 'CharacterNPR', enabled: [] },
          enabled: true,
        };
  hgrpRefreshPermutation(material);
  return material;
}
