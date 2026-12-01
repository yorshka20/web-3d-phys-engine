import { GeometryData, GeometryMorphTargets, VertexFormat } from '../../geometry/GeometryFactory';
import { ByteReport, DownloadProgress, DownloadTally, fetchBytes } from '../../assets/download';
import { attachGLTFClips, extractGLTFRig } from '../../assets/gltfAnimations';
import {
  GLTFMaterial,
  GLTFMesh,
  GLTFMeshInstance,
  GLTFModel,
  GLTF_DEFAULT_MATERIAL,
  GLTFPrimitive,
  GLTFPrimitiveMaterial,
} from '../../assets/GltfModel';
import { PMXModel } from '../../assets/PMXModel';
import {
  createDefaultHGRPMaterial,
  HGRP_COMMON_SHELLS,
  HGRPCharacterFlags,
  createHGRPMaterialFromPreset,
  hgrpResolveObjectFrame,
  HGRPPreset,
  hgrpTextureAssetId,
} from '../../material/hgrp';
import { AlphaMode } from '../../material/types';
import { Accessor, Document, Material, Mesh, Node, Primitive, WebIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { mat4 } from 'gl-matrix';
import { Parser } from 'mmd-parser';
import {
  AssetDescriptor,
  AssetMetadata,
  assetRegistry,
  AssetType,
  RawDataType,
} from './AssetRegistry';
import { pmxAssetRegistry } from './PMXAssetRegistry';

// Decode images as authored: no alpha premultiplication — a data texture's RGB must survive
// its alpha (the SDF mask is alpha 0 over most of the face, the surface map's alpha is its
// smoothness, the iris base alpha is a highlight mask) — and no color-space conversion, since
// the sRGB texture formats do the decoding for color textures.
const IMAGE_DECODE_OPTIONS: ImageBitmapOptions = {
  premultiplyAlpha: 'none',
  colorSpaceConversion: 'none',
};

/**
 * Asset Loader - Centralized asset loading for the game engine
 * Only responsible for file loading and CPU data storage
 * Does NOT create GPU resources - that's handled by GPUResourceCoordinator
 */
export interface AssetLoadProgress extends DownloadProgress {
  // 'processing': every byte is in; the model is being parsed and its materials built
  phase: 'download' | 'processing';
}

export class AssetLoader {
  private static mmdParser = new Parser();

  /**
   * Initialize the asset loader
   * No longer needs GPU resource managers as dependencies
   */
  static initialize(): void {
    console.log('[AssetLoader] Initialized - CPU-only asset loading');
  }

  /**
   * Load PMX model from URL (for bundled assets)
   * @param url URL to the PMX file
   * @param assetId Unique identifier for the asset
   * @param priority Loading priority
   * @returns Promise that resolves when model is loaded
   */
  static async loadPMXModelFromURL(
    url: string,
    assetId: string,
    priority: 'low' | 'normal' | 'high' = 'normal',
  ): Promise<void> {
    try {
      console.log(`[AssetLoader] Loading PMX model from URL: ${url}`);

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

      console.log(`[AssetLoader] Successfully loaded PMX model: ${assetId}`);
    } catch (error) {
      console.error(`[AssetLoader] Failed to load PMX model ${assetId}:`, error);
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
  static async loadPMXModelFromFile(
    file: File,
    assetId: string,
    priority: 'low' | 'normal' | 'high' = 'normal',
  ): Promise<void> {
    try {
      console.log(`[AssetLoader] Loading PMX model from file: ${file.name}`);

      // Parse PMX file to CPU data
      const pmxData = await this.parsePMXFile(file);

      // Register with asset registry
      const metadata: AssetMetadata = {
        type: 'pmx_model',
        dependencies: [], // PMX models may have texture dependencies
        memorySize: file.size,
      };

      assetRegistry.register(assetId, pmxData, metadata);

      console.log(`[AssetLoader] Successfully loaded PMX model: ${assetId}`);
    } catch (error) {
      console.error(`[AssetLoader] Failed to load PMX model ${assetId}:`, error);
      throw error;
    }
  }

  /**
   * Load texture from URL (for bundled assets)
   * @param url URL to the texture file
   * @param assetId Unique identifier for the asset
   * @param priority Loading priority
   * @returns Promise that resolves when texture is loaded
   */
  static async loadTextureFromURL(
    url: string,
    assetId: string,
    priority: 'low' | 'normal' | 'high' = 'normal',
    report?: ByteReport,
  ): Promise<void> {
    try {
      console.log(`[AssetLoader] Loading texture from URL: ${url}`);

      // The registry holds exactly one decoded-image type — ImageBitmap — so every GPU-texture
      // creation site can rely on it (HTMLImageElement registrations silently fell through
      // MaterialBinder's ImageBitmap check and rendered as the default white texture).
      const bytes = await fetchBytes(url, report);
      await this.loadTextureFromBlob(new Blob([bytes]), assetId);

      console.log(`[AssetLoader] Successfully loaded texture: ${assetId}`);
    } catch (error) {
      console.error(`[AssetLoader] Failed to load texture ${assetId}:`, error);
      throw error;
    }
  }

  /**
   * Load texture from File object (for user file selection)
   * @param file Texture file object
   * @param assetId Unique identifier for the asset
   * @param priority Loading priority
   * @returns Promise that resolves when texture is loaded
   */
  static async loadTextureFromFile(
    file: File,
    assetId: string,
    priority: 'low' | 'normal' | 'high' = 'normal',
  ): Promise<void> {
    try {
      console.log(`[AssetLoader] Loading texture from file: ${file.name}`);

      // File is a Blob; decode through the same ImageBitmap registration path as URLs
      await this.loadTextureFromBlob(file, assetId);

      console.log(`[AssetLoader] Successfully loaded texture: ${assetId}`);
    } catch (error) {
      console.error(`[AssetLoader] Failed to load texture ${assetId}:`, error);
      throw error;
    }
  }

  /**
   * Load multiple assets in parallel
   * @param assets Array of asset loading tasks
   * @returns Promise that resolves when all assets are loaded
   */
  static async loadAssets(assets: AssetLoadingTask[]): Promise<void> {
    console.log(`[AssetLoader] Loading ${assets.length} assets in parallel`);

    const loadPromises = assets.map(async (asset) => {
      try {
        switch (asset.type) {
          case 'pmx_model_url':
            await this.loadPMXModelFromURL(asset.url, asset.assetId, asset.priority);
            break;
          case 'pmx_model_file':
            await this.loadPMXModelFromFile(asset.file, asset.assetId, asset.priority);
            break;
          case 'texture_url':
            await this.loadTextureFromURL(asset.url, asset.assetId, asset.priority);
            break;
          case 'texture_file':
            await this.loadTextureFromFile(asset.file, asset.assetId, asset.priority);
            break;
          case 'gltf_model_url': {
            const a = asset as unknown as {
              url: string;
              assetId: string;
              priority?: 'low' | 'normal' | 'high';
            };
            await this.loadGLTFModelFromURL(a.url, a.assetId, a.priority);
            break;
          }
          default:
            throw new Error(`Unknown asset type: ${(asset as AssetLoadingTask).type}`);
        }
      } catch (error) {
        console.error(`[AssetLoader] Failed to load asset ${asset.assetId}:`, error);
        throw error;
      }
    });

    await Promise.all(loadPromises);
    console.log(`[AssetLoader] Successfully loaded all ${assets.length} assets`);
  }

  /**
   * Load GLTF/GLB model from URL and parse into CPU-side GeometryData arrays.
   * This does not create any GPU resources; it only registers CPU data.
   */
  static async loadGLTFModelFromURL(
    url: string,
    assetId: string,
    priority: 'low' | 'normal' | 'high' = 'normal',
    // Optional per-document material conversion hook: material families that join external
    // data onto glb materials (HGRP presets by material name) replace the default PBR
    // extraction here instead of maintaining a second glTF ingestion path.
    materialResolver?: (mat: Material, materialIndex: number) => Promise<GLTFPrimitiveMaterial>,
  ): Promise<void> {
    console.log(`[AssetLoader] Loading GLTF model from URL: ${url}`);
    let doc: Document;
    try {
      doc = await this.createGLTFIO().read(url);
    } catch (error) {
      console.error(`[AssetLoader] Failed to load GLTF model ${assetId}:`, error);
      throw error;
    }
    await this.registerGLTFDocument(doc, assetId, materialResolver);
  }

  private static createGLTFIO(): WebIO {
    // Register extensions to support texture transforms
    return new WebIO().registerExtensions(ALL_EXTENSIONS);
  }

  /**
   * Convert a parsed glTF document into CPU-side GeometryData arrays and register it. This
   * does not create any GPU resources.
   */
  private static async registerGLTFDocument(
    doc: Document,
    assetId: string,
    materialResolver?: (mat: Material, materialIndex: number) => Promise<GLTFPrimitiveMaterial>,
  ): Promise<void> {
    try {
      const root = doc.getRoot();
      const scene = root.getDefaultScene() ?? root.listScenes()[0];
      const dependencies: string[] = [];
      const meshes: GLTFMesh[] = [];
      const instances: GLTFMeshInstance[] = [];
      const meshIndices = new Map<Mesh, number>();

      const meshNodes: Node[] = [];
      scene?.traverse((node) => {
        if (node.getMesh()) meshNodes.push(node);
      });

      // glTF materials are document-level and shared across primitives: convert each source
      // material once and let sharing primitives reference the same GLTFMaterial (and its
      // textures), instead of duplicating per primitive.
      const materials = new Map<Material, GLTFPrimitiveMaterial>();
      const resolveMaterial =
        materialResolver ??
        ((mat: Material, materialIndex: number) =>
          this.extractMaterial(mat, assetId, materialIndex));

      for (const node of meshNodes) {
        const mesh = node.getMesh()!;
        let meshIndex = meshIndices.get(mesh);
        if (meshIndex === undefined) {
          const primitives: GLTFPrimitive[] = [];
          for (const primitive of mesh.listPrimitives()) {
            const geometry = this.convertGLTFPrimitiveToGeometry(primitive);
            // Extract material and load textures
            const mat = primitive.getMaterial();
            let material: GLTFPrimitiveMaterial = GLTF_DEFAULT_MATERIAL;
            if (mat) {
              const converted = materials.get(mat);
              if (converted) {
                material = converted;
              } else {
                material = await resolveMaterial(mat, materials.size);
                materials.set(mat, material);
              }
            }

            primitives.push({ geometry, material });
          }
          meshIndex = meshes.length;
          meshes.push({
            name: mesh.getName(),
            primitives,
            ...AssetLoader.readMorphWeights(mesh, primitives),
          });
          meshIndices.set(mesh, meshIndex);
        }

        // A skinned mesh is positioned by its joints alone — glTF 2.0 §3.7.3.2 requires
        // ignoring the transform of the node that references the skinned mesh.
        const skin = node.getSkin();
        const worldMatrix = skin ? mat4.create() : mat4.clone(node.getWorldMatrix());
        const skinIndex = skin ? root.listSkins().indexOf(skin) : undefined;
        instances.push({ meshIndex, worldMatrix, skinIndex });
      }

      const rig = extractGLTFRig(doc);

      // Materials that shade in a joint's frame (the HGRP face shader, in the head's) learn
      // their joint from the skin they are drawn with.
      if (rig.skins && rig.nodes) {
        const nodes = rig.nodes;
        for (const instance of instances) {
          if (instance.skinIndex === undefined) {
            continue;
          }
          const jointNames = rig.skins[instance.skinIndex].joints.map((node) => nodes[node].name);
          for (const primitive of meshes[instance.meshIndex].primitives) {
            if (primitive.material.materialType === 'hgrp') {
              hgrpResolveObjectFrame(primitive.material, jointNames);
            }
          }
        }
      }

      if (instances.length === 0) {
        console.warn(`[AssetLoader] GLTF model has no renderable scene nodes: ${assetId}`);
      }

      // Register GLTF model as a CPU asset
      const metadata: AssetMetadata = {
        type: 'gltf',
        dependencies,
      };

      const model: GLTFModel = { meshes, instances, ...rig };
      assetRegistry.register(assetId, model, metadata);

      // Load textures referenced by the model (best-effort)
      await this.loadTexturesForGLTF(dependencies);

      console.log(`[AssetLoader] Successfully loaded GLTF model: ${assetId}`);
    } catch (error) {
      console.error(`[AssetLoader] Failed to load GLTF model ${assetId}:`, error);
      throw error;
    }
  }

  /**
   * Load an HGRP character: register the preset's textures (namespaced per character), then
   * load the glb with materials joined from the preset by material name. The preset is the
   * material authority; glb materials without a preset entry are default-filled.
   */
  static async loadHGRPCharacter(config: {
    url: string;
    assetId: string;
    preset: HGRPPreset;
    textureUrls: Record<string, string>; // texture filename -> served URL
    flags?: HGRPCharacterFlags;
    priority?: 'low' | 'normal' | 'high';
    onProgress?: (progress: AssetLoadProgress) => void;
  }): Promise<void> {
    const { url, assetId, preset, textureUrls, flags = {}, priority = 'normal' } = config;
    const onProgress = config.onProgress ?? (() => {});
    const tally = new DownloadTally((progress) => onProgress({ phase: 'download', ...progress }));
    // The model downloads alongside the textures: every file's size is then known from the
    // first responses, and the glb is not left waiting on the last texture to start
    const modelBytes = fetchBytes(url, tally.track());
    // Awaited only after the textures; mark it handled so a texture failure does not also
    // surface the model's rejection as unhandled
    modelBytes.catch(() => undefined);
    const character = preset.character;

    const filenames = new Set<string>();
    for (const material of Object.values(preset.materials)) {
      for (const filename of Object.values(material.textures)) {
        filenames.add(filename);
      }
    }
    // The shadow shells' masks: referenced by no preset material (their material JSON did not
    // survive the rip), consumed by the default-fill OverlayShadow materials when present
    for (const shell of Object.values(HGRP_COMMON_SHELLS)) {
      if (shell.mask in textureUrls) {
        filenames.add(shell.mask);
      }
    }

    await Promise.all(
      Array.from(filenames).map(async (filename) => {
        const textureUrl = textureUrls[filename];
        if (!textureUrl) {
          console.warn(`[AssetLoader] HGRP preset references a missing texture file: ${filename}`);
          return;
        }
        // The id is derived from the character and the filename, so a registered one already
        // holds this exact image: a character and the prop it carries share one preset and
        // texture folder, and re-decoding the whole set for the prop costs hundreds of MB.
        const textureAssetId = hgrpTextureAssetId(character, filename);
        if (assetRegistry.getAssetDescriptor(textureAssetId)) {
          return;
        }
        await this.loadTextureFromURL(textureUrl, textureAssetId, priority, tally.track());
      }),
    );

    const doc = await this.createGLTFIO().readBinary(await modelBytes);
    onProgress({ phase: 'processing', ...tally.progress() });
    await this.registerGLTFDocument(doc, assetId, async (mat) => {
      const materialName = mat.getName();
      const presetMaterial = preset.materials[materialName];
      if (!presetMaterial) {
        console.warn(
          `[AssetLoader] glb material has no HGRP preset entry, default-filling: ${materialName}`,
        );
        return createDefaultHGRPMaterial(
          character,
          materialName,
          (filename) => filename in textureUrls,
        );
      }
      return createHGRPMaterialFromPreset(character, materialName, presetMaterial, flags);
    });
  }

  /**
   * Attach clip files to a rigged model, in the order given: each URL is a glTF document
   * carrying a character's node hierarchy and its animations (scripts/hgrp/anim-convert.mjs
   * writes one per clip), joined onto the model by node path — the model glb itself never has
   * to be rewritten for a clip. The attached clips take the entry's name, which is how a
   * clip baked against another character is told apart in the list; a clip that is not the
   * model's own is expected to name bones it lacks, so only an own clip's dropped channels
   * are worth a warning.
   */
  static async loadGLTFClips(
    assetId: string,
    clips: readonly { name: string; url: string; own?: boolean }[],
  ): Promise<void> {
    const model = assetRegistry.getAssetDescriptor<'gltf'>(assetId)?.rawData as
      | GLTFModel
      | undefined;
    if (!model) {
      throw new Error(`[AssetLoader] ${assetId} is not a loaded glTF model`);
    }
    const io = this.createGLTFIO();
    for (const entry of clips) {
      const doc = await io.read(entry.url);
      const { attached, droppedChannels } = attachGLTFClips(model, doc);
      attached.forEach((clip, i) => {
        clip.name = attached.length === 1 ? entry.name : `${entry.name}#${i}`;
      });
      if (attached.length === 0) {
        console.warn(`[AssetLoader] ${assetId}: clip file ${entry.name} carries no animation`);
      }
      if (droppedChannels > 0) {
        const report = entry.own === false ? console.log : console.warn;
        report(
          `[AssetLoader] ${assetId}: clip ${entry.name} drives ${droppedChannels} channels on nodes the model lacks`,
        );
      }
    }
  }

  /**
   * Extract one document-level GLTF material and load its embedded textures
   */
  private static async extractMaterial(
    mat: Material,
    assetId: string,
    materialIndex: number,
  ): Promise<GLTFMaterial> {
    const material: GLTFMaterial = {
      baseColorFactor: mat.getBaseColorFactor() as [number, number, number, number],
      metallicFactor: mat.getMetallicFactor(),
      roughnessFactor: mat.getRoughnessFactor(),
      emissiveFactor: mat.getEmissiveFactor() as [number, number, number],
      alphaMode: mat.getAlphaMode().toLowerCase() as AlphaMode,
      alphaCutoff: mat.getAlphaCutoff(),
      doubleSided: mat.getDoubleSided(),
      normalScale: mat.getNormalScale(),
      occlusionStrength: mat.getOcclusionStrength(),
      materialType: 'gltf',
      customShaderId: 'gltf_material_shader',
      materialKey: `gltf_${assetId}_mat_${materialIndex}`,
    };

    // Process all texture types
    const textures = [
      { tex: mat.getBaseColorTexture(), key: 'baseColorTexture' as const },
      { tex: mat.getMetallicRoughnessTexture(), key: 'metallicRoughnessTexture' as const },
      { tex: mat.getNormalTexture(), key: 'normalTexture' as const },
      { tex: mat.getOcclusionTexture(), key: 'occlusionTexture' as const },
      { tex: mat.getEmissiveTexture(), key: 'emissiveTexture' as const },
    ];

    for (const { tex, key } of textures) {
      if (tex) {
        const imageData = tex.getImage();
        const mimeType = tex.getMimeType();
        const textureId = `${assetId}_${key}_mat${materialIndex}`;

        if (!imageData) continue;

        try {
          // Load texture from embedded binary data
          await this.loadTextureFromBlob(
            new Blob([imageData.buffer as ArrayBuffer], { type: mimeType }),
            textureId,
          );
          material[key] = textureId;
        } catch (error) {
          console.warn(`[AssetLoader] Failed to load texture ${key} for ${assetId}:`, error);
        }
      }
    }

    return material;
  }

  /**
   * Load texture from Blob data (for embedded GLTF textures)
   */
  private static async loadTextureFromBlob(blob: Blob, assetId: string): Promise<void> {
    try {
      const imageBitmap = await createImageBitmap(blob, IMAGE_DECODE_OPTIONS);

      const metadata: AssetMetadata = {
        type: 'texture',
        dependencies: [],
        memorySize: imageBitmap.width * imageBitmap.height * 4, // RGBA
      };

      assetRegistry.register(assetId, imageBitmap, metadata);

      console.log(`[AssetLoader] Loaded texture from blob: ${assetId}`);
    } catch (error) {
      console.error(`[AssetLoader] Failed to load texture from blob:`, error);
      throw error;
    }
  }

  /**
   * Convert a glTF primitive to our interleaved GeometryData (pos+normal+uv) format.
   */
  private static readAccessorAsFloats(accessor: Accessor): Float32Array {
    if (!accessor.getNormalized()) {
      return new Float32Array(accessor.getArray() as ArrayLike<number>);
    }
    const size = accessor.getElementSize();
    const out = new Float32Array(accessor.getCount() * size);
    const element = new Array<number>(size).fill(0);
    for (let i = 0; i < accessor.getCount(); i++) {
      accessor.getElement(i, element);
      out.set(element, i * size);
    }
    return out;
  }

  // A mesh's morph targets are shared by its primitives (glTF 2.0 §3.7.2.2: every primitive of
  // a morphed mesh has the same number of targets); targetNames is the de-facto extras
  // convention the exporters (Blender, three.js) agree on.
  private static readMorphWeights(
    mesh: Mesh,
    primitives: GLTFPrimitive[],
  ): Pick<GLTFMesh, 'weights' | 'targetNames'> {
    const count = primitives[0]?.geometry.morphTargets?.count ?? 0;
    if (count === 0) return {};
    const defaults = mesh.getWeights();
    const weights = Float32Array.from({ length: count }, (_, t) => defaults[t] ?? 0);
    const names = (mesh.getExtras() as { targetNames?: unknown }).targetNames;
    const targetNames =
      Array.isArray(names) && names.length === count ? names.map(String) : undefined;
    return { weights, targetNames };
  }

  private static convertGLTFPrimitiveToGeometry(primitive: Primitive): GeometryData {
    const position = primitive.getAttribute('POSITION');
    if (!position) {
      throw new Error('GLTF primitive missing POSITION attribute');
    }

    const normal = primitive.getAttribute('NORMAL');
    const uv0 = primitive.getAttribute('TEXCOORD_0');
    const uv1 = primitive.getAttribute('TEXCOORD_1');
    const color = primitive.getAttribute('COLOR_0');
    const joints = primitive.getAttribute('JOINTS_0');
    const weights = primitive.getAttribute('WEIGHTS_0');
    const tangent = primitive.getAttribute('TANGENT');
    const indices = primitive.getIndices();

    // Get arrays
    const posArr = new Float32Array(position.getArray() as ArrayLike<number>);
    const normalArr = normal ? new Float32Array(normal.getArray() as ArrayLike<number>) : null;
    const uv0Arr = uv0 ? new Float32Array(uv0.getArray() as ArrayLike<number>) : null;
    const uv1Arr = uv1 ? new Float32Array(uv1.getArray() as ArrayLike<number>) : null;
    // COLOR_0 is commonly stored as normalized u8/u16 (Blender's exporter does); getArray()
    // would hand back the raw integers, so read through getElement, which applies the
    // normalization. The HGRP converter bakes the outline's smooth normal into this slot.
    const colorArr = color ? AssetLoader.readAccessorAsFloats(color) : null;
    const jointsArr = joints ? new Uint32Array(joints.getArray() as ArrayLike<number>) : null;
    const weightsArr = weights ? new Float32Array(weights.getArray() as ArrayLike<number>) : null;
    const tangentArr = tangent ? new Float32Array(tangent.getArray() as ArrayLike<number>) : null;
    const vertexCount = posArr.length / 3;

    // A primitive without indices is valid glTF (vertices are consumed sequentially, spec
    // 3.7.2.1); synthesize 0..n-1 so the renderer's indexed-only draw path still covers it.
    // Index width follows the source accessor: u32 stays u32, u8 widens to u16 (WebGPU has
    // no uint8 index format). The draw-time format is derived from the array type.
    const srcIndices = indices?.getArray();
    let indexArr: Uint16Array | Uint32Array;
    if (!srcIndices) {
      indexArr =
        vertexCount > 0x10000
          ? Uint32Array.from({ length: vertexCount }, (_, i) => i)
          : Uint16Array.from({ length: vertexCount }, (_, i) => i);
    } else if (srcIndices instanceof Uint32Array) {
      indexArr = new Uint32Array(srcIndices);
    } else {
      indexArr = new Uint16Array(srcIndices as ArrayLike<number>);
    }

    // Calculate vertex stride for GLTF format
    // GLTF vertex layout: pos(3) + normal(3) + uv0(2) + uv1(2) + color(4) + joints(4) + weights(4) + tangent(4)
    // All attributes must be present with default values if not provided
    const stride = 3 + 3 + 2 + 2 + 4 + 4 + 4 + 4; // Total: 26 floats per vertex

    const vertices = new Float32Array(vertexCount * stride);
    // JOINTS_0 is declared uint32x4 in the vertex layout, so its four slots must carry the
    // integer BIT PATTERN, not a float conversion — writing 5 through the Float32Array view
    // stores 0x40A00000 and the shader reads joint 1084227584. Same buffer, integer view.
    const verticesAsU32 = new Uint32Array(vertices.buffer);

    for (let i = 0; i < vertexCount; i++) {
      const pi = i * 3;
      const ui = i * 2;
      const ci = i * 4;
      let vi = i * stride;

      // Position (3 floats) - always present
      vertices[vi++] = posArr[pi];
      vertices[vi++] = posArr[pi + 1];
      vertices[vi++] = posArr[pi + 2];

      // Normal (3 floats) - use actual data or default (0, 1, 0)
      if (normalArr) {
        vertices[vi++] = normalArr[pi];
        vertices[vi++] = normalArr[pi + 1];
        vertices[vi++] = normalArr[pi + 2];
      } else {
        vertices[vi++] = 0.0;
        vertices[vi++] = 1.0;
        vertices[vi++] = 0.0;
      }

      // UV0 (2 floats) - use actual data or default (0, 0)
      if (uv0Arr) {
        vertices[vi++] = uv0Arr[ui];
        vertices[vi++] = uv0Arr[ui + 1];
      } else {
        vertices[vi++] = 0.0;
        vertices[vi++] = 0.0;
      }

      // UV1 (2 floats) - use actual data or default (0, 0)
      if (uv1Arr) {
        vertices[vi++] = uv1Arr[ui];
        vertices[vi++] = uv1Arr[ui + 1];
      } else {
        vertices[vi++] = 0.0;
        vertices[vi++] = 0.0;
      }

      // Color (4 floats) - use actual data or default (1, 1, 1, 1)
      if (colorArr) {
        const colorStride = colorArr.length / vertexCount;
        if (colorStride === 3) {
          vertices[vi++] = colorArr[ci];
          vertices[vi++] = colorArr[ci + 1];
          vertices[vi++] = colorArr[ci + 2];
          vertices[vi++] = 1.0; // default alpha
        } else if (colorStride === 4) {
          vertices[vi++] = colorArr[ci];
          vertices[vi++] = colorArr[ci + 1];
          vertices[vi++] = colorArr[ci + 2];
          vertices[vi++] = colorArr[ci + 3];
        } else {
          vertices[vi++] = 1.0;
          vertices[vi++] = 1.0;
          vertices[vi++] = 1.0;
          vertices[vi++] = 1.0;
        }
      } else {
        vertices[vi++] = 1.0;
        vertices[vi++] = 1.0;
        vertices[vi++] = 1.0;
        vertices[vi++] = 1.0;
      }

      // Joints (4 uints, written through the integer view - see verticesAsU32 above)
      if (jointsArr) {
        verticesAsU32[vi++] = jointsArr[ci];
        verticesAsU32[vi++] = jointsArr[ci + 1];
        verticesAsU32[vi++] = jointsArr[ci + 2];
        verticesAsU32[vi++] = jointsArr[ci + 3];
      } else {
        verticesAsU32[vi++] = 0;
        verticesAsU32[vi++] = 0;
        verticesAsU32[vi++] = 0;
        verticesAsU32[vi++] = 0;
      }

      // Weights (4 floats) - use actual data or default (1, 0, 0, 0)
      if (weightsArr) {
        vertices[vi++] = weightsArr[ci] || 0;
        vertices[vi++] = weightsArr[ci + 1] || 0;
        vertices[vi++] = weightsArr[ci + 2] || 0;
        vertices[vi++] = weightsArr[ci + 3] || 0;
      } else {
        vertices[vi++] = 1.0;
        vertices[vi++] = 0.0;
        vertices[vi++] = 0.0;
        vertices[vi++] = 0.0;
      }

      // Tangent (4 floats) - use actual data or default (1, 0, 0, 1)
      if (tangentArr) {
        vertices[vi++] = tangentArr[ci] || 1;
        vertices[vi++] = tangentArr[ci + 1] || 0;
        vertices[vi++] = tangentArr[ci + 2] || 0;
        vertices[vi++] = tangentArr[ci + 3] || 1; // handedness
      } else {
        vertices[vi++] = 1.0;
        vertices[vi++] = 0.0;
        vertices[vi++] = 0.0;
        vertices[vi++] = 1.0;
      }
    }

    // Calculate bounds
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity;
    let maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity;
    for (let i = 0; i < posArr.length; i += 3) {
      const x = posArr[i];
      const y = posArr[i + 1];
      const z = posArr[i + 2];
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      maxZ = Math.max(maxZ, z);
    }

    // Determine vertex format based on available attributes
    // GLTF models should use 'gltf' format to support all GLTF vertex attributes
    const vertexFormat: VertexFormat = 'gltf';

    // GLTF format always includes all vertex attributes (with defaults if not provided)
    // Set all GLTF vertex attribute flags
    const vertexAttributes = 0x01 | 0x02 | 0x04 | 0x40 | 0x08 | 0x10 | 0x80; // All GLTF attributes

    const geometry: GeometryData = {
      vertices,
      indices: indexArr,
      vertexCount,
      indexCount: indexArr.length,
      vertexFormat,
      primitiveType: 'triangle-list',
      bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
      // Add vertex attributes for pipeline creation
      vertexAttributes,
      morphTargets: AssetLoader.readMorphTargets(primitive, vertexCount),
    };

    return geometry;
  }

  // TANGENT deltas (glTF allows them) are not read: the tangent frame of a morphed vertex keeps
  // its rest orientation, which the small offsets of a face morph do not visibly disturb.
  private static readMorphTargets(
    primitive: Primitive,
    vertexCount: number,
  ): GeometryMorphTargets | undefined {
    const targets = primitive.listTargets();
    if (targets.length === 0) return undefined;
    const deltas = new Float32Array(targets.length * vertexCount * 8);
    targets.forEach((target, t) => {
      const position = target.getAttribute('POSITION');
      const normal = target.getAttribute('NORMAL');
      const positionArr = position ? AssetLoader.readAccessorAsFloats(position) : null;
      const normalArr = normal ? AssetLoader.readAccessorAsFloats(normal) : null;
      for (let i = 0; i < vertexCount; i++) {
        const o = (t * vertexCount + i) * 8;
        if (positionArr) deltas.set(positionArr.subarray(i * 3, i * 3 + 3), o);
        if (normalArr) deltas.set(normalArr.subarray(i * 3, i * 3 + 3), o + 4);
      }
    });
    return { count: targets.length, deltas };
  }

  /**
   * Load textures referenced by a GLTF model URIs.
   */
  private static async loadTexturesForGLTF(textureUris: string[]): Promise<void> {
    const unique = Array.from(new Set(textureUris));
    const tasks = unique.map(async (uri) => {
      try {
        await this.loadTextureFromURL(uri, uri);
      } catch (e) {
        console.warn('[AssetLoader] Failed to load GLTF texture:', uri, e);
      }
    });
    await Promise.all(tasks);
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
      console.error('[AssetLoader] Failed to parse PMX file:', error);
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
   * Get loaded asset by ID from registry
   * @param assetId Asset identifier
   * @returns Asset descriptor or undefined
   */
  static getAsset<T extends AssetType>(assetId: string): AssetDescriptor<T> | undefined {
    return assetRegistry.getAssetDescriptor(assetId) as AssetDescriptor<T> | undefined;
  }

  /**
   * Get asset CPU data by ID
   * @param assetId Asset identifier
   * @returns Asset CPU data or undefined
   */
  static getAssetData<T extends AssetType>(assetId: string): RawDataType<T> | undefined {
    return assetRegistry.getAssetData(assetId) as RawDataType<T> | undefined;
  }

  /**
   * Get all loaded assets from registry
   * @returns Array of all asset descriptors
   */
  static getAllAssets(): AssetDescriptor<AssetType>[] {
    return assetRegistry.getAllAssets() as AssetDescriptor<AssetType>[];
  }

  /**
   * Get assets by type from registry
   * @param type Asset type
   * @returns Array of assets of the specified type
   */
  static getAssetsByType<T extends AssetType>(type: T): AssetDescriptor<T>[] {
    return assetRegistry.getAssetsByType(type);
  }

  /**
   * Clear all loaded assets
   */
  static clearAssets(): void {
    assetRegistry.clearAssets();
    console.log('[AssetLoader] Cleared all assets');
  }

  /**
   * Get asset loading statistics
   * @returns Asset statistics
   */
  static getAssetStats(): AssetStats {
    const memoryStats = assetRegistry.getMemoryStats();
    return {
      total: memoryStats.assetCount,
      byType: memoryStats.byType,
      memoryUsage: memoryStats.totalMemory,
    };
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
    console.log(`[AssetLoader] Loading ${texturePaths.length} textures for model: ${modelId}`);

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
              `[AssetLoader] No URL found for texture: ${originalPath} (model: ${modelId})`,
            );
            return;
          }

          // Load texture with namespaced ID
          await this.loadTextureFromURL(textureUrl, texturePath);
        } else {
          // This is a regular path from PMX file, try to get URL from textureUrlMap first
          const textureUrl = pmxAssetRegistry.getTextureUrl(modelId, texturePath);
          const namespacedId = `${modelId}/${texturePath}`;

          if (textureUrl) {
            // Use URL from textureUrlMap (handles Chinese characters correctly)
            await this.loadTextureFromURL(textureUrl, namespacedId);
          } else {
            // Fallback: construct URL from base path
            const basePath = `/assets/${modelId}/`;
            const fallbackUrl = basePath + texturePath;
            await this.loadTextureFromURL(fallbackUrl, namespacedId);
          }
        }
      } catch (error) {
        console.error(`[AssetLoader] Failed to load texture ${texturePath}:`, error);
      }
    });

    // Wait for all textures to load
    await Promise.all(loadPromises);
    console.log(`[AssetLoader] All textures loaded for model: ${modelId}`);
  }
}

/**
 * Asset loading task types
 */
export type AssetLoadingTask =
  | {
      type: 'pmx_model_url';
      url: string;
      assetId: string;
      priority?: 'low' | 'normal' | 'high';
    }
  | {
      type: 'pmx_model_file';
      file: File;
      assetId: string;
      priority?: 'low' | 'normal' | 'high';
    }
  | {
      type: 'texture_url';
      url: string;
      assetId: string;
      priority?: 'low' | 'normal' | 'high';
    }
  | {
      type: 'texture_file';
      file: File;
      assetId: string;
      priority?: 'low' | 'normal' | 'high';
    }
  | {
      type: 'gltf_model_url';
      url: string;
      assetId: string;
      priority?: 'low' | 'normal' | 'high';
    };

/**
 * Asset statistics
 */
export interface AssetStats {
  total: number;
  byType: Record<AssetType, number>;
  memoryUsage: number;
}
