import type { ProceduralMaterial } from '@renderer/material/procedural';

// The stage's procedural looks: no asset behind any of them. Colours linear. Each user names its
// own material key (a key's GPU resources belong to the entity that first draws it)

export function hgrpSnowLook(materialKey: string): ProceduralMaterial {
  return {
    materialType: 'procedural',
    materialKey,
    shape: 'snowflake',
    colors: [
      [0.82, 0.86, 0.92],
      [0.62, 0.7, 0.82],
      [0.95, 0.97, 1],
    ],
    roughness: 0.35,
    transmission: 0.6,
    detail: [0.8, 0.5, 0.5, 0],
    doubleSided: true,
  };
}

export function hgrpLeafLook(materialKey: string): ProceduralMaterial {
  return {
    materialType: 'procedural',
    materialKey,
    shape: 'leaf',
    colors: [
      [0.12, 0.25, 0.03],
      [0.42, 0.3, 0.03],
      [0.22, 0.07, 0.02],
    ],
    roughness: 0.6,
    transmission: 0.5,
    detail: [0.5, 0.3, 0.7, 0.6],
    doubleSided: true,
  };
}
