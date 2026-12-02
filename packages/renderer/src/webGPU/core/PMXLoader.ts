import { mat4 } from 'gl-matrix';
import { Parser } from 'mmd-parser';
import { PMXModel } from '../../assets/PMXModel';
import { AssetLoader } from './AssetLoader';
import { AssetMetadata, assetRegistry } from './AssetRegistry';
import { pmxAssetRegistry } from './PMXAssetRegistry';

/**
 * PMX model loading: parse (mmd-parser), convert to the engine's coordinate system, register
 * the CPU data and its textures. Kept apart from AssetLoader so only the pages that load PMX
 * bundle the parser.
 */
export class PMXLoader {
  private static mmdParser = new Parser();

  /**
   * Load PMX model from URL (for bundled assets)
   * @param url URL to the PMX file
   * @param assetId Unique identifier for the asset
   * @param priority Loading priority
   * @returns Promise that resolves when model is loaded
   */
  static async loadModelFromURL(
    url: string,
    assetId: string,
    priority: 'low' | 'normal' | 'high' = 'normal',
  ): Promise<void> {
    try {
      console.log(`[PMXLoader] Loading PMX model from URL: ${url}`);

      // Fetch the PMX file
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Failed to fetch PMX model: ${response.statusText}`);
      }

      const arrayBuffer = await response.arrayBuffer();
      const filename = url.split('/').pop() || 'model.pmx';
      const file = new File([arrayBuffer], filename, { type: 'application/octet-stream' });

      // Parse PMX file to CPU data
      const pmxData = await this.parsePMXFile(file);

      // Get texture dependencies from PMXAssetRegistry descriptor instead of PMX file
      const descriptor = pmxAssetRegistry.getDescriptor(assetId);
      let textureDependencies: string[] = [];

      if (descriptor) {
        // Use descriptor-defined texture paths
        textureDependencies = pmxAssetRegistry.getAllTexturePaths(assetId);
      } else {
        // Fallback to PMX file texture dependencies
        textureDependencies = this.extractTextureDependencies(pmxData);
      }

      // Register with asset registry
      const metadata: AssetMetadata = {
        type: 'pmx_model',
        dependencies: textureDependencies,
        memorySize: arrayBuffer.byteLength,
      };

      assetRegistry.register(assetId, pmxData, metadata);

      // Load textures after PMX model is registered
      await this.loadTexturesForModel(textureDependencies, assetId);

      console.log(`[PMXLoader] Successfully loaded PMX model: ${assetId}`);
    } catch (error) {
      console.error(`[PMXLoader] Failed to load PMX model ${assetId}:`, error);
      throw error;
    }
  }

  /**
   * Load PMX model from File object (for user file selection)
   * @param file PMX file object
   * @param assetId Unique identifier for the asset
   * @param priority Loading priority
   * @returns Promise that resolves when model is loaded
   */
  static async loadModelFromFile(
    file: File,
    assetId: string,
    priority: 'low' | 'normal' | 'high' = 'normal',
  ): Promise<void> {
    try {
      console.log(`[PMXLoader] Loading PMX model from file: ${file.name}`);

      // Parse PMX file to CPU data
      const pmxData = await this.parsePMXFile(file);

      // Register with asset registry
      const metadata: AssetMetadata = {
        type: 'pmx_model',
        dependencies: [], // PMX models may have texture dependencies
        memorySize: file.size,
      };

      assetRegistry.register(assetId, pmxData, metadata);

      console.log(`[PMXLoader] Successfully loaded PMX model: ${assetId}`);
    } catch (error) {
      console.error(`[PMXLoader] Failed to load PMX model ${assetId}:`, error);
      throw error;
    }
  }

  /**
   * Parse PMX file to CPU data
   * @param file PMX file
   * @returns Parsed PMX data
   */
  private static async parsePMXFile(file: File): Promise<PMXModel> {
    try {
      const arrayBuffer = await file.arrayBuffer();

      // Parse PMX file using mmd-parser
      const pmxData = this.mmdParser.parsePmx(arrayBuffer) as PMXModel;

      // transform PMX coordinates
      this.transformPMXCoordinates(pmxData);

      return pmxData;
    } catch (error) {
      console.error('[PMXLoader] Failed to parse PMX file:', error);
      throw new Error('Invalid PMX file format');
    }
  }

  private static transformPMXCoordinates(pmxData: PMXModel): void {
    // 1. vertex position and normal
    if (pmxData.vertices) {
      for (const vertex of pmxData.vertices) {
        if (vertex.position) {
          vertex.position[2] = -vertex.position[2]; // flip Z axis
        }
        if (vertex.normal) {
          vertex.normal[2] = -vertex.normal[2]; // flip normal Z axis
        }
      }
    }

    // bone position and tail position
    if (pmxData.bones) {
      for (const bone of pmxData.bones) {
        // convert bone position
        if (bone.position) {
          bone.position[2] = -bone.position[2];
        }

        // convert bone tail position
        if (bone.tailPosition) {
          bone.tailPosition[2] = -bone.tailPosition[2];
        }

        // convert bone offset position
        if (bone.offsetPosition) {
          bone.offsetPosition[2] = -bone.offsetPosition[2];
        }

        // convert bone transform matrix (if exists)
        if (bone.transform) {
          this.transformBoneMatrix(bone.transform);
        }

        // convert inverse bind matrix (for skinning)
        if (bone.inverseBindMatrix) {
          this.transformBoneMatrix(bone.inverseBindMatrix);
        }
      }
    }

    if (pmxData.morphs) {
      for (const morph of pmxData.morphs) {
        if (morph.type === 1) {
          // vertex morph
          for (const element of morph.elements) {
            if (element.offset) {
              element.offset[2] = -element.offset[2]; // flip Z axis offset
            }
          }
        } else if (morph.type === 2) {
          // bone morph
          for (const element of morph.elements) {
            if (element.position) {
              element.position[2] = -element.position[2]; // flip position offset
            }
          }
        }
      }
    }

    // 4. other data that needs to be converted (rigid bodies, joints, etc.)
    if (pmxData.rigidBodies) {
      for (const rigidBody of pmxData.rigidBodies) {
        if (rigidBody.position) {
          rigidBody.position[2] = -rigidBody.position[2];
        }
        if (rigidBody.rotation) {
          rigidBody.rotation[2] = -rigidBody.rotation[2];
        }
      }
    }
  }

  // transform 4x4 matrix's Z axis related components
  private static transformBoneMatrix(matrix: mat4): void {
    // matrix is 16 element array stored in row-major or column-major
    // assume it is column-major (OpenGL/WebGPU standard):
    // [0  4  8  12]   [M00 M01 M02 M03]
    // [1  5  9  13] = [M10 M11 M12 M13]
    // [2  6  10 14]   [M20 M21 M22 M23]
    // [3  7  11 15]   [M30 M31 M32 M33]

    // flip Z axis related matrix elements
    matrix[8] = -matrix[8]; // M02 (column 3, row 1)
    matrix[9] = -matrix[9]; // M12 (column 3, row 2)
    matrix[10] = -matrix[10]; // M22 (column 3, row 3)
    matrix[11] = -matrix[11]; // M32 (column 3, row 4)

    // flip Z axis related translation components
    matrix[14] = -matrix[14]; // M23 (Z axis translation)
  }

  /**
   * Extract texture dependencies from PMX model data
   */
  private static extractTextureDependencies(pmxData: PMXModel): string[] {
    const dependencies: string[] = [];

    if (pmxData.textures && Array.isArray(pmxData.textures)) {
      for (const texture of pmxData.textures) {
        if (texture && texture.path) {
          dependencies.push(texture.path);
        }
      }
    }

    return dependencies;
  }

  /**
   * Load textures for a specific model
   */
  private static async loadTexturesForModel(
    texturePaths: string[],
    modelId: string,
  ): Promise<void> {
    console.log(`[PMXLoader] Loading ${texturePaths.length} textures for model: ${modelId}`);

    // Load all textures in parallel for better performance
    const loadPromises = texturePaths.map(async (texturePath) => {
      try {
        // Check if this is a namespaced path (from descriptor)
        if (texturePath.includes('/') && texturePath.startsWith(`${modelId}/`)) {
          // This is a namespaced path from descriptor, extract original path
          const originalPath = texturePath.substring(modelId.length + 1);

          // Get URL from PMXAssetRegistry
          const textureUrl = pmxAssetRegistry.getTextureUrl(modelId, originalPath);

          if (!textureUrl) {
            console.warn(
              `[PMXLoader] No URL found for texture: ${originalPath} (model: ${modelId})`,
            );
            return;
          }

          // Load texture with namespaced ID
          await AssetLoader.loadTextureFromURL(textureUrl, texturePath);
        } else {
          // This is a regular path from PMX file, try to get URL from textureUrlMap first
          const textureUrl = pmxAssetRegistry.getTextureUrl(modelId, texturePath);
          const namespacedId = `${modelId}/${texturePath}`;

          if (textureUrl) {
            // Use URL from textureUrlMap (handles Chinese characters correctly)
            await AssetLoader.loadTextureFromURL(textureUrl, namespacedId);
          } else {
            // Fallback: construct URL from base path
            const basePath = `/assets/${modelId}/`;
            const fallbackUrl = basePath + texturePath;
            await AssetLoader.loadTextureFromURL(fallbackUrl, namespacedId);
          }
        }
      } catch (error) {
        console.error(`[PMXLoader] Failed to load texture ${texturePath}:`, error);
      }
    });

    // Wait for all textures to load
    await Promise.all(loadPromises);
    console.log(`[PMXLoader] All textures loaded for model: ${modelId}`);
  }
}
