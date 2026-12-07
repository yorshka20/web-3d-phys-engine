import { Component } from '@ecs/core/ecs/Component';
import type { IEntity } from '@ecs/core/ecs/types';
import { AssetDescriptor, assetRegistry, AssetType } from '@renderer/webGPU/core/AssetRegistry';
import { PMXModel } from '@renderer/assets/PMXModel';

/**
 * PMX Mesh Component
 * Represents a PMX model loaded from file using the new asset system
 * This component holds asset references, not GPU resources
 */
export class PMXMeshComponent extends Component {
  public static readonly componentName = 'PMXMesh';

  public assetId: string; // Asset ID in the registry
  public assetDescriptor: AssetDescriptor | null = null; // Asset descriptor (lazy loaded)

  public textureBasePath: string = ''; // Base path for texture loading

  constructor(assetId: string, textureBasePath: string = '') {
    super(PMXMeshComponent.componentName);
    this.assetId = assetId;
    this.textureBasePath = textureBasePath;
  }

  /**
   * Resolve asset reference from registry
   */
  resolveAsset<T extends AssetType>(): AssetDescriptor<T> | null {
    if (!this.assetDescriptor) {
      this.assetDescriptor = assetRegistry.getAssetDescriptor(
        this.assetId,
      ) as AssetDescriptor<T> | null;
    }
    return this.assetDescriptor as AssetDescriptor<T> | null;
  }

  // Attached, the component is one of its asset's users (AssetRegistry)
  onAttach(entity: IEntity): void {
    super.onAttach(entity);
    assetRegistry.acquire(this.assetId);
  }

  onDetach(): void {
    assetRegistry.release(this.assetId);
    super.onDetach();
  }

  /**
   * Forget the resolved descriptor
   */
  releaseAsset(): void {
    this.assetDescriptor = null;
  }

  /**
   * Get asset CPU data (PMX model data)
   */
  getAssetData(): unknown | null {
    const descriptor = this.resolveAsset();
    return descriptor?.rawData || null;
  }

  /**
   * Get PMX model data with type safety
   */
  getPMXModelData(): PMXModel | null {
    const data = this.getAssetData();
    return data as PMXModel | null;
  }

  /**
   * Check if the model is loaded and ready for rendering
   */
  isLoaded(): boolean {
    return this.assetDescriptor !== null;
  }

  /**
   * Set texture base path
   */
  setTextureBasePath(path: string): void {
    this.textureBasePath = path;
  }

  /**
   * Clone the component
   */
  clone(): PMXMeshComponent {
    const cloned = new PMXMeshComponent(this.assetId);
    cloned.assetDescriptor = this.assetDescriptor;
    return cloned;
  }
}
