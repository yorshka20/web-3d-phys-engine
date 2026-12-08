// Every .wgsl under this directory, keyed by its path relative to shaders/ ('core/uniforms.wgsl',
// 'lighting/scene_light.wgsl'). Vite expands the glob into static imports at build time and the
// wgsl-loader plugin inlines each file as a string, so dropping a new .wgsl into this tree IS
// its registration — no import list to maintain.
// The glob options must stay an inline object literal: Vite analyses the call statically.
const wgslFiles = import.meta.glob<string>('./**/*.wgsl', { eager: true, import: 'default' });

export const shaderFragmentRegistry = new Map<string, string>(
  Object.entries(wgslFiles).map(
    ([path, source]) => [path.replace(/^\.\//, ''), source] as [string, string],
  ),
);

/** Supplies fragments the renderer's files do not hold; `lookup` reads those files. */
export type ShaderFragmentSource = (
  path: string,
  lookup: (path: string) => string | undefined,
) => string | undefined;

// Fragment lookup for the compiler: the file registry first, then the material families'
// fragments (MaterialFamily.shaderFragment: their own files, and those they generate on demand —
// only those of the modules the scene draws with are ever generated).
export function resolveShaderFragment(
  path: string,
  families?: ShaderFragmentSource,
): string | undefined {
  return (
    shaderFragmentRegistry.get(path) ??
    families?.(path, (include) => shaderFragmentRegistry.get(include))
  );
}

/**
 * A fragment supplied at runtime, from outside the renderer's shader tree (a simulation's
 * kernels handed over in a frame job). A path names one source: registering another under it
 * throws.
 */
export function registerShaderFragment(path: string, source: string): void {
  const known = shaderFragmentRegistry.get(path);
  if (known !== undefined && known !== source) {
    throw new Error(`Shader fragment ${path} is already registered with another source`);
  }
  shaderFragmentRegistry.set(path, source);
}
