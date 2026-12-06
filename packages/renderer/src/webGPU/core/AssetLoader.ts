import { GeometryData, GeometryMorphTargets, VertexFormat } from '../../geometry/GeometryFactory';
import {
  type ByteReport,
  type ByteSource,
  type DownloadProgress,
  DownloadTally,
  fetchBytes,
  urlByteSource,
} from '../../assets/download';
import { compressedTextureBytes, type CompressedTextureTarget } from '../../assets/ktx2/types';
import { isKTX2 } from '../../assets/ktx2/file';
import { readAccessorFloats } from '../../assets/accessor';
import { applyGLTFDocumentEdits, type GLTFDocumentEdits } from '../../assets/gltfEdits';
import { withGLTFCodecs } from '../../assets/gltfIO';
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
import {
  createDefaultHGRPMaterial,
  HGRPCharacterFlags,
  createHGRPMaterialFromPreset,
  hgrpResolveObjectFrame,
  HGRPPreset,
} from '../../material/hgrp';
import { AlphaMode } from '../../material/types';
import { Accessor, Document, Material, Mesh, Node, Primitive, WebIO } from '@gltf-transform/core';
import { mat4 } from 'gl-matrix';
import {
  AssetDescriptor,
  AssetMetadata,
  assetRegistry,
  AssetType,
  RawDataType,
} from './AssetRegistry';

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

export interface HGRPCharacterLoad {
  model: ByteSource;
  assetId: string;
  preset: HGRPPreset;
  textures: Readonly<Record<string, ByteSource>>; // texture filename -> its bytes
  flags?: HGRPCharacterFlags;
  // Posed by clips attached afterwards (loadGLTFClips): the node hierarchy is kept even when
  // the model has no skin or animation of its own, a rigid prop whose nodes its clips move
  posed?: boolean;
  // A variant of the model, applied to its document before it is registered
  edits?: GLTFDocumentEdits;
  priority?: 'low' | 'normal' | 'high';
  onProgress?: (progress: AssetLoadProgress) => void;
}

export interface ClipSource {
  name: string;
  source: ByteSource;
  // The model's own clip: its channels on missing nodes are worth a warning
  own?: boolean;
  // Carried onto the attached clip (AnimationClip.tags)
  tags?: readonly string[];
}

export class AssetLoader {
  /**
   * Initialize the asset loader
   * No longer needs GPU resource managers as dependencies
   */
  static initialize(): void {
    console.log('[AssetLoader] Initialized - CPU-only asset loading');
  }

  /**
   * Load texture from URL (for bundled assets)
   * @param url URL to the texture file
   * @param assetId Unique identifier for the asset
   * @param priority Loading priority
   * @param track Byte report for the download
   * @returns Promise that resolves when texture is loaded
   *
   * An id already registered, or being loaded, is not loaded again: callers that share a
   * texture (one file referenced by several materials, under the one id its URL gives it) all
   * wait on the same load. `track` is asked for a byte report only by the call that downloads
   * the file.
   */
  static loadTextureFromURL(
    url: string,
    assetId: string,
    priority: 'low' | 'normal' | 'high' = 'normal',
    track?: () => ByteReport,
  ): Promise<void> {
    return this.loadTexture(urlByteSource(url), assetId, priority, track);
  }

  /** loadTextureFromURL for bytes from any source; the id defaults to the source's. */
  static loadTexture(
    source: ByteSource,
    assetId = source.id,
    priority: 'low' | 'normal' | 'high' = 'normal',
    track?: () => ByteReport,
  ): Promise<void> {
    if (assetRegistry.getAssetDescriptor(assetId)) return Promise.resolve();
    let load = this.textureLoads.get(assetId);
    if (!load) {
      load = this.fetchTexture(source, assetId, track?.()).finally(() =>
        this.textureLoads.delete(assetId),
      );
      this.textureLoads.set(assetId, load);
    }
    return load;
  }

  private static readonly textureLoads = new Map<string, Promise<void>>();

  /**
   * The block format KTX2 textures are transcoded to: set by the renderer from its device's
   * features (assets/ktx2 compressedTextureTarget). WebGPU guarantees every adapter one of
   * BC and ASTC, so null means a device created without requesting them.
   */
  static compressedTextureTarget: CompressedTextureTarget | null = null;

  private static async loadCompressedTexture(bytes: Uint8Array, assetId: string): Promise<void> {
    const target = this.compressedTextureTarget;
    if (!target) {
      throw new Error(`${assetId} is KTX2, but the device has neither BC nor ASTC enabled`);
    }
    // Loaded on demand: the transcoder's worker and wasm are fetched only once one is needed
    const { transcodeKTX2 } = await import('../../assets/ktx2/transcoder');
    const owned =
      bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? (bytes.buffer as ArrayBuffer)
        : (bytes.slice().buffer as ArrayBuffer);
    const texture = await transcodeKTX2(owned, target);
    assetRegistry.register(assetId, texture, {
      type: 'texture',
      dependencies: [],
      memorySize: compressedTextureBytes(texture),
    });
  }

  private static async fetchTexture(
    source: ByteSource,
    assetId: string,
    report?: ByteReport,
  ): Promise<void> {
    try {
      console.log(`[AssetLoader] Loading texture: ${source.id}`);

      // The registry holds exactly one decoded-image type — ImageBitmap — so every GPU-texture
      // creation site can rely on it (HTMLImageElement registrations silently fell through
      // MaterialBinder's ImageBitmap check and rendered as the default white texture).
      const bytes = await source.read(report);
      if (isKTX2(bytes)) {
        await this.loadCompressedTexture(bytes, assetId);
      } else {
        await this.loadTextureFromBlob(new Blob([bytes]), assetId);
      }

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
      // A .gltf references its buffers and images by URIs relative to the document, which
      // WebIO resolves; a binary glTF is self-contained, read as bytes whatever its URL's
      // extension (WebIO would pick the format by it).
      const io = await this.createGLTFIO();
      doc = /\.gltf(?:[?#]|$)/i.test(url)
        ? await io.read(url)
        : await io.readBinary(await fetchBytes(url));
    } catch (error) {
      console.error(`[AssetLoader] Failed to load GLTF model ${assetId}:`, error);
      throw error;
    }
    await this.registerGLTFDocument(doc, assetId, materialResolver);
  }

  /** A binary glTF from any byte source, registered like loadGLTFModelFromURL's. */
  static async loadGLB(source: ByteSource, assetId: string): Promise<void> {
    const io = await this.createGLTFIO();
    await this.registerGLTFDocument(await io.readBinary(await source.read()), assetId);
  }

  private static createGLTFIO(): Promise<WebIO> {
    // Register extensions to support texture transforms
    return withGLTFCodecs(new WebIO());
  }

  /**
   * Convert a parsed glTF document into CPU-side GeometryData arrays and register it. This
   * does not create any GPU resources.
   */
  private static async registerGLTFDocument(
    doc: Document,
    assetId: string,
    materialResolver?: (mat: Material, materialIndex: number) => Promise<GLTFPrimitiveMaterial>,
    // The joint the HGRP materials shading in the head's frame take as their object frame
    headJoint?: string,
    posed = false,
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
        instances.push({ meshIndex, worldMatrix, skinIndex, node: root.listNodes().indexOf(node) });
      }

      const rig = extractGLTFRig(doc, posed);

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
              hgrpResolveObjectFrame(primitive.material, jointNames, headJoint);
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
   * Load an HGRP character: register the preset's textures (each under its source's id, so a
   * file shared with an asset loaded before is not loaded again), then
   * load the glb with materials joined from the preset by material name. The preset is the
   * material authority; glb materials without a preset entry are default-filled.
   *
   * An asset id already registered, or being loaded, is not loaded again: the id names the
   * asset, so a variant (other edits, other flags) needs an id of its own. `onProgress` hears
   * only the call that loads.
   */
  static loadHGRPCharacter(config: HGRPCharacterLoad): Promise<void> {
    const { assetId } = config;
    if (assetRegistry.getAssetDescriptor(assetId)) return Promise.resolve();
    let load = this.modelLoads.get(assetId);
    if (!load) {
      load = this.fetchHGRPCharacter(config).finally(() => this.modelLoads.delete(assetId));
      this.modelLoads.set(assetId, load);
    }
    return load;
  }

  private static readonly modelLoads = new Map<string, Promise<void>>();

  private static async fetchHGRPCharacter(config: HGRPCharacterLoad): Promise<void> {
    const {
      model,
      assetId,
      preset,
      textures,
      flags = {},
      posed,
      edits,
      priority = 'normal',
    } = config;
    const onProgress = config.onProgress ?? (() => {});
    const tally = new DownloadTally((progress) => onProgress({ phase: 'download', ...progress }));
    // The model downloads alongside the textures: every file's size is then known from the
    // first responses, and the glb is not left waiting on the last texture to start
    const modelBytes = model.read(tally.track());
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

    await Promise.all(
      Array.from(filenames).map(async (filename) => {
        const texture = textures[filename];
        if (!texture) {
          console.warn(`[AssetLoader] HGRP preset references a missing texture file: ${filename}`);
          return;
        }
        // Registered under its source's id, so a file already loaded is not loaded again: a
        // character and the prop it carries share one preset and texture folder, the weapons one
        // texture folder between them, and re-decoding a set costs hundreds of MB.
        await this.loadTexture(texture, texture.id, priority, () => tally.track());
      }),
    );

    const textureId = (filename: string) => textures[filename]?.id;
    const doc = await (await this.createGLTFIO()).readBinary(await modelBytes);
    if (edits) applyGLTFDocumentEdits(doc, edits);
    onProgress({ phase: 'processing', ...tally.progress() });
    await this.registerGLTFDocument(
      doc,
      assetId,
      async (mat) => {
        const materialName = mat.getName();
        const presetMaterial = preset.materials[materialName];
        if (!presetMaterial) {
          console.warn(
            `[AssetLoader] glb material has no HGRP preset entry, default-filling: ${materialName}`,
          );
          return createDefaultHGRPMaterial(character, materialName);
        }
        return createHGRPMaterialFromPreset(
          character,
          materialName,
          presetMaterial,
          textureId,
          flags,
        );
      },
      preset.headJoint,
      posed,
    );
  }

  /**
   * Attach clip files to a rigged model, in the order given: each URL is a glTF document
   * carrying a character's node hierarchy and its animations (hgrp-cook anim-convert
   * writes one per clip), joined onto the model by node path — the model glb itself never has
   * to be rewritten for a clip. The attached clips take the entry's name, which is how a
   * clip baked against another character is told apart in the list; a clip that is not the
   * model's own is expected to name bones it lacks, so only an own clip's dropped channels
   * are worth a warning.
   *
   * A clip name already attached to the model, or being attached, is not loaded again: every
   * caller asking for it waits on the one load.
   */
  static async loadGLTFClips(assetId: string, clips: readonly ClipSource[]): Promise<void> {
    const model = assetRegistry.getAssetDescriptor<'gltf'>(assetId)?.rawData as
      | GLTFModel
      | undefined;
    if (!model) {
      throw new Error(`[AssetLoader] ${assetId} is not a loaded glTF model`);
    }
    for (const entry of clips) {
      await this.loadGLTFClip(assetId, model, entry);
    }
  }

  private static readonly clipLoads = new Map<string, Promise<void>>();

  private static loadGLTFClip(assetId: string, model: GLTFModel, entry: ClipSource): Promise<void> {
    const attached = (model.animations ?? []).some(
      (clip) => clip.name === entry.name || clip.name === `${entry.name}#0`,
    );
    if (attached) return Promise.resolve();
    const key = `${assetId}\n${entry.name}`;
    let load = this.clipLoads.get(key);
    if (!load) {
      load = this.attachGLTFClip(assetId, model, entry).finally(() => this.clipLoads.delete(key));
      this.clipLoads.set(key, load);
    }
    return load;
  }

  private static async attachGLTFClip(
    assetId: string,
    model: GLTFModel,
    entry: ClipSource,
  ): Promise<void> {
    const io = await this.createGLTFIO();
    // Through its byte source like the model, so a published clip decodes the same way
    const doc = await io.readBinary(await entry.source.read());
    const { attached, droppedChannels } = attachGLTFClips(model, doc);
    attached.forEach((clip, i) => {
      clip.name = attached.length === 1 ? entry.name : `${entry.name}#${i}`;
      if (entry.tags?.length) clip.tags = new Set(entry.tags);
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

  /**
   * Convert a glTF primitive to our interleaved GeometryData (pos+normal+uv) format.
   */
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
    // Float attributes may be stored as normalized integers (COLOR_0 in u8/u16 from Blender's
    // exporter, KHR_mesh_quantization's normals, UVs and weights); getArray() would hand back
    // the raw integers, so every one is read through readAccessorFloats. The HGRP converter
    // bakes the outline's smooth normal into COLOR_0.
    const posArr = readAccessorFloats(position);
    const normalArr = normal ? readAccessorFloats(normal) : null;
    const uv0Arr = uv0 ? readAccessorFloats(uv0) : null;
    const uv1Arr = uv1 ? readAccessorFloats(uv1) : null;
    const colorArr = color ? readAccessorFloats(color) : null;
    const jointsArr = joints ? new Uint32Array(joints.getArray() as ArrayLike<number>) : null;
    const weightsArr = weights ? readAccessorFloats(weights) : null;
    const tangentArr = tangent ? readAccessorFloats(tangent) : null;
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
      const positionArr = position ? readAccessorFloats(position) : null;
      const normalArr = normal ? readAccessorFloats(normal) : null;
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
}

/**
 * Asset loading task types
 */
export type AssetLoadingTask =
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
