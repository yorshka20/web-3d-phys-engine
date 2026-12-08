import type { ShaderModule } from './shaders/types/shader';

/**
 * A material family the renderer draws without defining it: its materials (`materialType`), the
 * shaders they draw with and how they reach the GPU. Handed to the renderer once, when it is
 * created (RendererExtensions); the renderer asks the family wherever it meets one of its
 * materials or shader ids.
 */
export interface MaterialFamily {
  /** The `materialType` of the family's materials. */
  readonly materialType: string;

  /** The family's fixed shader modules, registered with the renderer's catalog. */
  shaderModules(): ShaderModule[];
  /** A module for an id the catalog does not list; undefined if the id is not the family's. */
  deriveShaderModule(id: string): ShaderModule | undefined;
  /**
   * A shader fragment the family generates on demand (an include of one of its modules that no
   * .wgsl file holds); undefined if the path is not the family's. `lookup` reads the fragment
   * files.
   */
  generatedFragment(path: string, lookup: (path: string) => string | undefined): string | undefined;
}

/** What a renderer is created with beyond the device and canvas. */
export interface RendererExtensions {
  readonly materialFamilies?: readonly MaterialFamily[];
}

/** The material families of one renderer. */
export class MaterialFamilies {
  private readonly byType = new Map<string, MaterialFamily>();

  constructor(readonly all: readonly MaterialFamily[] = []) {
    for (const family of all) {
      if (this.byType.has(family.materialType)) {
        throw new Error(`Material family '${family.materialType}' is registered twice`);
      }
      this.byType.set(family.materialType, family);
    }
  }

  /** The family of a material type, or undefined for the renderer's own families. */
  of(materialType: string): MaterialFamily | undefined {
    return this.byType.get(materialType);
  }

  shaderModules(): ShaderModule[] {
    return this.all.flatMap((family) => family.shaderModules());
  }

  deriveShaderModule(id: string): ShaderModule | undefined {
    for (const family of this.all) {
      const module = family.deriveShaderModule(id);
      if (module) return module;
    }
    return undefined;
  }

  generatedFragment(
    path: string,
    lookup: (path: string) => string | undefined,
  ): string | undefined {
    for (const family of this.all) {
      const source = family.generatedFragment(path, lookup);
      if (source !== undefined) return source;
    }
    return undefined;
  }
}
