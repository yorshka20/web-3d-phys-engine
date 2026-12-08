import { shaderParamsLayout, shaderParamsWGSL } from './params';
import { resolveShaderFragment, type ShaderFragmentSource } from './registry';
import type { ShaderModule } from './types/shader';

/**
 * A module's WGSL as it is compiled: its include fragments in order, the runtimeParams block
 * generated from its declaration, then its main file. Defines are resolved by the compiler.
 */
export function composeShaderSource(module: ShaderModule, families?: ShaderFragmentSource): string {
  const parts: string[] = [];
  for (const include of module.includes ?? []) {
    const source = resolveShaderFragment(include, families);
    if (source === undefined) {
      throw new Error(`Shader fragment not found: ${include} (included by ${module.id})`);
    }
    parts.push(`// === ${include} ===\n${source.trim()}`);
  }
  const params = shaderParamsWGSL(shaderParamsLayout(module.runtimeParams));
  if (params) {
    parts.push(`// === generated: ${module.id} runtimeParams ===\n${params}`);
  }
  parts.push(`// === ${module.fileName} (main) ===\n${module.sourceCode.trim()}`);
  return parts.join('\n\n');
}
