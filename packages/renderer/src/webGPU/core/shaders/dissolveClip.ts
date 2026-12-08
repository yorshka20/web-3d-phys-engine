import { HGRP_MATERIAL_PARAMS_LAYOUT, hgrpSubsystem } from '../../../material/hgrp';
import { resolveShaderFragment } from './registry';

// The WGSL a depth-only pass splices in for its dissolve pipeline: the uniform struct, the
// group-3 declarations and vertex output, the UV-space helpers and the subsystem's hook include
// itself.
export function hgrpDissolveClipWgsl(): string {
  const fragment = (path: string): string => {
    const source = resolveShaderFragment(path);
    if (source === undefined) {
      throw new Error(`HGRP dissolve clip: fragment ${path} is not registered`);
    }
    return source;
  };
  return [
    HGRP_MATERIAL_PARAMS_LAYOUT.wgsl,
    fragment('core/unity_uv.wgsl'),
    fragment('passes/hgrp_dissolve_clip.wgsl'),
    fragment(hgrpSubsystem('characterDissolve').wgsl!.include),
  ].join('\n');
}
