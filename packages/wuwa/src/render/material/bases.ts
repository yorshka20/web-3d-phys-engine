import type { WuwaPresetMaterial } from '../../formats/preset';
import type { WuwaShaderVariant } from './descriptor';

// What the family makes of each base material a character's main slot sits on. The toon bases
// shade by their shading model; the rest are read onto the nearest shader the family has, or
// left undrawn where the game itself shows nothing at rest. The shader dump each mapping comes
// from is the kb's design/wuwa-assets/material-family.md §3.

// M_Char_Com_Special is M_Char_Com with effect layers on top (diamond glints, aurora, starry
// sky): its base pass is the common toon pass
const TOON_BASES = new Set(['M_Char_Com', 'M_CharV2_Com', 'M_Char_Com_Special']);

// Translucent parts: M_Char_BlurTransLucentGlass refracts and blurs the scene behind it, and
// M_Char_Glass is a matcap shell; both are drawn as toon-lit glass blended over what is behind
const GLASS_BASES = new Set(['M_Char_BlurTransLucentGlass', 'M_Char_Glass']);

// Bases whose layer the game reveals by XingHenControl, which material controllers raise during
// skills: at 0 the part shows nothing. M_Char_XinHen is the resonance star mark; M_Char_Aimisi_Heart
// (Aimisi's effect parts) is drawn from its BaseCol where the instance holds the control open.
const REVEALED_BASES = new Set(['M_Char_XinHen', 'M_Char_Aimisi_Heart']);

/** A base's texture parameters that stand in for the common slots' (WUWA_TEXTURE_SLOTS). */
const TEXTURE_ALIASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  M_Char_Aimisi_Heart: { MainTex: 'BaseCol' },
};

function revealed(material: WuwaPresetMaterial): boolean {
  return (material.floats.XingHenControl ?? 0) >= 0.5;
}

function toonVariant(shadingModel: string): WuwaShaderVariant | undefined {
  switch (shadingModel) {
    case 'MSM_ToonFace':
      return 'face';
    case 'MSM_ToonHair':
      return 'hair';
    case 'MSM_ToonCommon':
      return 'common';
    default:
      return undefined;
  }
}

/** How a main slot's base material is drawn; undefined when the family draws it nowhere. */
export function wuwaBaseVariant(material: WuwaPresetMaterial): WuwaShaderVariant | undefined {
  const { shader } = material;
  if (shader === 'M_Char_Eye') return 'eye';
  if (GLASS_BASES.has(shader)) return 'glass';
  if (TOON_BASES.has(shader)) return toonVariant(material.state.shadingModel);
  if (shader === 'M_Char_Aimisi_Heart' && revealed(material)) return 'common';
  return undefined;
}

/**
 * Whether an undrawn main slot is one the game shows nothing of at rest (a layer controllers
 * reveal), as opposed to a base the family has no shader for.
 */
export function wuwaHiddenAtRest(material: WuwaPresetMaterial): boolean {
  return REVEALED_BASES.has(material.shader) && !revealed(material);
}

// The bases whose base pass has M_Char_Com's PBR block (UsePBR) as the family ports it.
// M_CharV2_Com's is another one: metal, roughness and specular come from its region table
// (RegionIDTex), not from Normal_Roughness_Metallic
const COM_PBR_BASES = new Set(['M_Char_Com', 'M_Char_Com_Special']);

/** Whether a main slot's UsePBR is M_Char_Com's PBR block. */
export function wuwaHasComPbr(material: WuwaPresetMaterial): boolean {
  return COM_PBR_BASES.has(material.shader);
}

/** The texture parameter of `material` a slot reads, by the slot's UE parameter name. */
export function wuwaTextureParameter(material: WuwaPresetMaterial, parameter: string): string {
  return TEXTURE_ALIASES[material.shader]?.[parameter] ?? parameter;
}
