import { describe, expect, it } from 'vitest';
import { packParams, paramLayout, paramStructWGSL } from '../layout';
import { type ParamSchema, paramDefaults, withParamDefaults } from '../schema';

const LEAF = {
  palette: {
    type: 'palette',
    max: 3,
    default: [
      [1, 0, 0],
      [0, 1, 0],
    ],
  },
  size: { type: 'range', default: [0.5, 2], min: 0.1, max: 4 },
  look: { type: 'enum', options: ['dry', 'fresh'], default: 'fresh' },
  tint: { type: 'color', default: [0.1, 0.2, 0.3] },
} as const satisfies ParamSchema;

describe('param blocks', () => {
  it('lays a palette out as vec4 colours then its count', () => {
    const layout = paramLayout(LEAF);
    expect(layout.members.map((m) => [m.name, m.byteOffset])).toEqual([
      ['palette', 0],
      ['palette_count', 48],
      ['size', 56],
      ['look', 64],
      ['tint', 80],
    ]);
    expect(layout.byteSize).toBe(96);
    expect(paramStructWGSL('Leaf', layout)).toContain('palette: array<vec4<f32>, 3>,');
  });

  it('packs the values over the defaults: a palette, a range, an enum by index', () => {
    const layout = paramLayout(LEAF);
    const buffer = packParams(layout, { look: 'dry', palette: [[0, 0, 1]] });
    const floats = new Float32Array(buffer);
    const ints = new Int32Array(buffer);
    expect([...floats.slice(0, 4)]).toEqual([0, 0, 1, 1]);
    expect(ints[12]).toBe(1);
    expect([...floats.slice(14, 16)]).toEqual([0.5, 2]);
    expect(ints[16]).toBe(0);
    expect([...floats.slice(20, 23)]).toEqual([
      Math.fround(0.1),
      Math.fround(0.2),
      Math.fround(0.3),
    ]);
  });

  it('gives fresh values to edit, the set ones over the defaults', () => {
    const a = paramDefaults(LEAF);
    a.palette[0][0] = 0.5;
    expect(LEAF.palette.default[0][0]).toBe(1);
    const b = withParamDefaults(LEAF, { look: 'dry' });
    expect(b.look).toBe('dry');
    expect(b.size).toEqual([0.5, 2]);
  });
});
