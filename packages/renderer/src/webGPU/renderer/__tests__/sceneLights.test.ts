import { afterEach, describe, expect, it } from 'vitest';
import { LightData, LightType } from '../../../frame/types';
import { countSceneLights, packSceneLights, SCENE_LIGHT_FLOATS, sceneLights } from '../sceneLights';

function light(nprType: number, weight: number): LightData {
  return {
    type: LightType.SPOT,
    position: [1, 2, 3],
    direction: [0, 0, 1],
    color: [1, 0.5, 0.25],
    intensity: 2,
    weight,
    castShadow: false,
    range: 4,
    innerCone: 60,
    outerCone: 120,
    hgrp: { nprType, nprParams: [0.8, 0.1, 0.2, 0.3], falloffExponent: -1, specularIntensity: 1 },
  };
}

describe('packSceneLights', () => {
  afterEach(() => {
    sceneLights.enabled = false;
    sceneLights.types.fog = false;
  });

  it('packs the HGRP lights, a group fade scaling the color and a fog alpha', () => {
    sceneLights.enabled = true;
    sceneLights.types.fog = true;
    const out = new Float32Array(SCENE_LIGHT_FLOATS * 4);
    const plain: LightData = { ...light(0, 1), hgrp: undefined };
    expect(packSceneLights(out, [light(1, 0.5), plain, light(4, 0.5)])).toBe(2);
    expect(countSceneLights([light(1, 0.5), plain, light(4, 0.5)])).toBe(2);
    expect(Array.from(out.subarray(0, 8))).toEqual([1, 2, 3, 4, 1, 0.5, 0.25, -1]);
    expect(out[11]).toBeCloseTo(0.5);
    expect(out[12]).toBeCloseTo(1 / (Math.cos(Math.PI / 6) - 0.5));
    expect(out[15]).toBe(1);
    expect(out[16]).toBeCloseTo(0.8);
    // The fog light's alpha fades with it
    expect(out[SCENE_LIGHT_FLOATS + 16]).toBeCloseTo(0.4);
  });

  it('packs nothing while the rig is off', () => {
    expect(packSceneLights(new Float32Array(SCENE_LIGHT_FLOATS), [light(1, 1)])).toBe(0);
    expect(countSceneLights([light(1, 1)])).toBe(0);
  });
});
