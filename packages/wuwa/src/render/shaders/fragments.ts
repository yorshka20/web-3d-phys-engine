import type { ShaderFragmentSource } from '@renderer/webGPU/core/shaders/registry';
import { WUWA_SHADER_VARIANTS, type WuwaShaderVariant } from '../material/descriptor';
import { wuwaParamsWgsl } from '../material/params';
import { wuwaMaterialBindingsWgsl, wuwaOutlineBindingsWgsl } from '../resources';

// The family's .wgsl files, keyed by their path relative to this directory: the same key space as
// the renderer's own fragments, so an include path names one fragment whichever tree holds it.
// Vite expands the glob statically; its options must stay an inline object literal.
const files = import.meta.glob<string>('./**/*.wgsl', { eager: true, import: 'default' });

const WUWA_SHADER_FILES: ReadonlyMap<string, string> = new Map(
  Object.entries(files).map(([path, source]) => [path.replace(/^\.\//, ''), source]),
);

export const WUWA_PARAMS_FRAGMENT = 'generated/wuwa_params.wgsl';
export const WUWA_MATERIAL_BINDINGS_FRAGMENT = 'generated/wuwa_material_bindings.wgsl';
export const WUWA_OUTLINE_BINDINGS_FRAGMENT = 'generated/wuwa_outline_bindings.wgsl';

/** The constants a variant's module is compiled with (WUWA_HAIR picks the hair's specular). */
export function wuwaVariantFragment(variant: WuwaShaderVariant): string {
  return `generated/wuwa_variant_${variant}.wgsl`;
}

const GENERATED: ReadonlyMap<string, () => string> = new Map([
  [WUWA_PARAMS_FRAGMENT, wuwaParamsWgsl],
  [WUWA_MATERIAL_BINDINGS_FRAGMENT, wuwaMaterialBindingsWgsl],
  [WUWA_OUTLINE_BINDINGS_FRAGMENT, wuwaOutlineBindingsWgsl],
  ...WUWA_SHADER_VARIANTS.map((variant): [string, () => string] => [
    wuwaVariantFragment(variant),
    () => `const WUWA_HAIR: bool = ${variant === 'hair'};\n`,
  ]),
]);

/** One of the family's .wgsl files, by its include path. */
export function wuwaShaderFile(path: string): string | undefined {
  return WUWA_SHADER_FILES.get(path);
}

/** A fragment of the family's shaders: one of its files, or one its tables generate. */
export const wuwaShaderFragment: ShaderFragmentSource = (path) =>
  WUWA_SHADER_FILES.get(path) ?? GENERATED.get(path)?.();
