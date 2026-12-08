import { hgrpGeneratedFragment } from '../../material/hgrp';
import type { MaterialFamily } from '../core/materialFamily';
import { deriveHGRPShaderModule, hgrpShaderModules } from './shaderModules';

/** The HGRP material family, as the renderer draws it. */
export function createHGRPMaterialFamily(): MaterialFamily {
  return {
    materialType: 'hgrp',
    shaderModules: hgrpShaderModules,
    deriveShaderModule: deriveHGRPShaderModule,
    generatedFragment: hgrpGeneratedFragment,
  };
}
