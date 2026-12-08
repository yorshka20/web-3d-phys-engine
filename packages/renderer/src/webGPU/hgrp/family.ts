import {
  hgrpDepthWriteProperty,
  hgrpFixedDepthCompare,
  hgrpFurPrepass,
  hgrpGeneratedFragment,
  type HGRPMaterialDescriptor,
  hgrpParticleShaderForId,
  hgrpParticleShaderId,
  hgrpPermutationForShaderId,
  hgrpPermutationShaderId,
  type HGRPStencilRole,
  hgrpStencilRole,
  isHGRPShaderId,
} from '../../material/hgrp';
import type { MaterialPipelineFacts } from '../../material/types';
import { BindGroupManager } from '../core/BindGroupManager';
import { Inject, ServiceTokens } from '../core/decorators';
import {
  getOrCreateHGRPMaterialBindGroupLayout,
  hgrpStencilState,
} from '../core/HGRPMaterialResources';
import type { MaterialSource } from '../core/MaterialBinder';
import type { MaterialFamily } from '../core/materialFamily';
import {
  type MaterialDepthFacts,
  materialFloat,
  unityCompareFunction,
} from '../core/pipeline/types';
import type { ShaderModule } from '../core/shaders/types/shader';
import { HGRPMaterialBinder } from './HGRPMaterialBinder';
import { deriveHGRPShaderModule, hgrpShaderModules } from './shaderModules';

/** The HGRP material family, as the renderer draws it. */
export class HGRPMaterialFamily implements MaterialFamily {
  readonly materialType = 'hgrp';

  private readonly binder = new HGRPMaterialBinder();

  @Inject(ServiceTokens.BIND_GROUP_MANAGER) private accessor bindGroupManager!: BindGroupManager;

  ownsShaderId(id: string): boolean {
    return isHGRPShaderId(id);
  }

  shaderModules(): ShaderModule[] {
    return hgrpShaderModules();
  }

  deriveShaderModule(id: string): ShaderModule | undefined {
    return deriveHGRPShaderModule(id);
  }

  generatedFragment(
    path: string,
    lookup: (path: string) => string | undefined,
  ): string | undefined {
    return hgrpGeneratedFragment(path, lookup);
  }

  // Depth write: opaque materials write; blend materials that still write depth carry the
  // material's own ZWrite state (_ZWrite, the value the authored forward pass binds — its
  // inspector toggle _TransparentDepthWrite usually sets it, but the fur shells override it);
  // the opaque fur's main draw writes none, its coverage pre-draw already did (hgrpFurPrepass).
  // Depth test: a blend material's is its own ZTest state (_ZTest, a Unity CompareFunction): the
  // asset set's transparent materials carry LessEqual, which the fur shells need — pushed in clip
  // xy only, they sit at the root surface's depth and pass over one another by draw order.
  // Opaque materials keep 'less': their Equal pairs with a prepass this renderer does not reuse
  // (DepthPrepass) — except the opaque fur, whose coverage pre-draw is encoded into the forward
  // pass's own depth, so its main draw tests Equal.
  pipelineFacts(facts: MaterialPipelineFacts): MaterialDepthFacts {
    const material = facts as HGRPMaterialDescriptor;
    const blend = material.alphaMode === 'blend';
    const furPrepassed = hgrpFurPrepass(material);
    return {
      depthWrite: blend
        ? materialFloat(material, hgrpDepthWriteProperty(material.variant)) === 1
        : !furPrepassed,
      depthCompare:
        hgrpFixedDepthCompare(material.variant) ??
        (blend
          ? unityCompareFunction(materialFloat(material, '_ZTest'))
          : furPrepassed
            ? 'equal'
            : 'less'),
      stencil: hgrpStencilRole(material),
    };
  }

  stencilState(stencil: string): Partial<GPUDepthStencilState> {
    return hgrpStencilState(stencil as HGRPStencilRole);
  }

  // A particle shader id names the permutation it was derived from, so both kinds of id resolve
  // to the material's own group 2
  materialLayout(shaderId: string): GPUBindGroupLayout {
    return getOrCreateHGRPMaterialBindGroupLayout(
      this.bindGroupManager,
      hgrpParticleShaderForId(shaderId)?.permutation ?? hgrpPermutationForShaderId(shaderId),
    );
  }

  bindMaterial(source: MaterialSource): GPUBindGroup {
    return this.binder.ensureMaterialBindGroup(source);
  }

  particleShaderId(material: MaterialPipelineFacts, streams: readonly string[]): string {
    return hgrpParticleShaderId(
      hgrpPermutationShaderId((material as HGRPMaterialDescriptor).permutation),
      streams,
    );
  }
}

/** The HGRP material family, as the renderer draws it. */
export function createHGRPMaterialFamily(): MaterialFamily {
  return new HGRPMaterialFamily();
}
