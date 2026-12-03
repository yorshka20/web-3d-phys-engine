import type { EntityVfxAdditive, EntityVfxDissolve } from '@renderer/assets/vfx/entityTypes';
import type { VfxCurve } from '@renderer/assets/vfx/types';

const zero: VfxCurve = { kind: 'const', value: 0 };
// value = t over the schedule
export const ramp: VfxCurve = { kind: 'curve', samples: [0, 1], scale: 1 };

// The shape of the export's P_exhibit_wpn_appear_endminf: a looping cutoff dissolve that
// reveals the weapon from its bottom up over 0.6 s
export function dissolve(overrides: Partial<EntityVfxDissolve> = {}): EntityVfxDissolve {
  return {
    kind: 'dissolve',
    name: 'appear',
    priority: 0,
    rendererMask: -1,
    useScaledTime: true,
    loop: true,
    duration: 0.6,
    useLoopCurve: false,
    loopDuration: 1,
    useEndCurve: false,
    endDuration: 1,
    cutoff: { autoBounds: true, absoluteBounds: 3, localDirection: true, direction: [0, 1, 0] },
    unsupported: [],
    allowSimultaneous: false,
    uvSet: 0,
    cutoffUseDissolve: 0,
    dissolveTexture: null,
    dissolveTextureST: [1, 1, 0, 0],
    edgeSharp: 1,
    emissiveColor: [766.9961, 766.9961, 766.9961, 1],
    emissiveEdge: 0.05,
    useLocalScreenUV: false,
    start: { dissolve: ramp, cutoff: ramp },
    loopCurves: { dissolve: zero, cutoff: zero },
    end: { dissolve: zero, cutoff: zero },
    ...overrides,
  };
}

export function additive(overrides: Partial<EntityVfxAdditive> = {}): EntityVfxAdditive {
  return {
    kind: 'additive',
    name: 'overlay',
    priority: 0,
    rendererMask: -67108865,
    useScaledTime: true,
    loop: false,
    duration: 0.72,
    useLoopCurve: false,
    loopDuration: 1,
    useEndCurve: false,
    endDuration: 1,
    cutoff: null,
    unsupported: [],
    preset: 'overlay.preset.json',
    material: 'M_overlay',
    enableVertColorIfMeshHasVFXVertColor: true,
    vertColorFromPreset: false,
    useDissolveCurve: false,
    useScanCurve: false,
    useStartCurve: true,
    start: { opacity: ramp, dissolve: zero, scan: zero, cutoff: zero, custom: [] },
    loopCurves: { opacity: zero, dissolve: zero, custom: [] },
    end: { opacity: zero, dissolve: zero, custom: [] },
    ...overrides,
  };
}
