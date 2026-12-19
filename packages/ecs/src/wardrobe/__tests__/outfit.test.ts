import { describe, expect, it } from 'vitest';
import {
  bodyTriangles,
  drawnNodes,
  hiddenBody,
  trianglesOver,
  type WardrobeBody,
  type WardrobeItem,
  wornItems,
} from '../outfit';

const bits = (...on: number[]) => {
  const out = new Uint8Array(2);
  for (const i of on) out[i >> 3] |= 1 << (i & 7);
  return out;
};

const body: WardrobeBody = {
  triangles: 12,
  nodes: [
    { node: 'up', region: 'skin', triangles: 5, firstTriangle: 0 },
    { node: 'down', region: 'skin', triangles: 5, firstTriangle: 5 },
    { node: 'under', region: 'undertop', triangles: 2, firstTriangle: 10 },
  ],
};

const item = (source: string, slot: string, rest: Partial<WardrobeItem> = {}): WardrobeItem => ({
  id: `${source}/${slot}`,
  slot,
  source,
  nodes: [{ node: slot }],
  ...rest,
});

const items = [
  item('a', 'top', { hides: bits(0, 1, 2), replaces: ['undertop'] }),
  item('a', 'shoes', { hides: bits(8, 9) }),
  item('a', 'stockings', {
    nodes: [
      { node: 'stockings', under: Uint16Array.of(5, 8, 0xffff, 9) },
      { node: 'stockings_foot', when: { sameSource: { shoes: true } } },
    ],
    hides: bits(5, 6),
  }),
  item('a', 'hair', {
    nodes: [{ node: 'hair' }, { node: 'scalp', when: { worn: { headwear: false } } }],
  }),
  item('b', 'shoes', { hides: bits(8) }),
  item('b', 'headwear'),
];
const byId = new Map(items.map((entry) => [entry.id, entry]));

describe('wardrobe outfit', () => {
  const nodes = (outfit: Record<string, string>, id: string) =>
    drawnNodes(byId.get(id)!, wornItems(items, outfit)).map(({ node }) => node);

  it('wears the item named in each slot', () => {
    expect(wornItems(items, { shoes: 'b/shoes', top: 'a/top' }).map(({ id }) => id)).toEqual([
      'a/top',
      'b/shoes',
    ]);
  });

  it('draws a node while its condition holds', () => {
    expect(nodes({ hair: 'a/hair' }, 'a/hair')).toEqual(['hair', 'scalp']);
    expect(nodes({ hair: 'a/hair', headwear: 'b/headwear' }, 'a/hair')).toEqual(['hair']);
    expect(nodes({ stockings: 'a/stockings', shoes: 'a/shoes' }, 'a/stockings')).toEqual([
      'stockings',
      'stockings_foot',
    ]);
    expect(nodes({ stockings: 'a/stockings', shoes: 'b/shoes' }, 'a/stockings')).toEqual([
      'stockings',
    ]);
    expect(nodes({ stockings: 'a/stockings' }, 'a/stockings')).toEqual(['stockings']);
  });

  it('leaves of the body what no item hides or stands in for', () => {
    const worn = wornItems(items, { top: 'a/top', shoes: 'a/shoes' });
    const drawn = bodyTriangles(body, hiddenBody(body, worn), new Set(['undertop']));
    expect([...drawn.keys()]).toEqual(['up', 'down']);
    expect([...drawn.get('up')!]).toEqual([3, 4]);
    expect([...drawn.get('down')!]).toEqual([0, 1, 2]);
  });

  it('refuses a bitmap shorter than the body', () => {
    expect(() => hiddenBody(body, [item('c', 'top', { hides: new Uint8Array(1) })])).toThrow();
  });

  it('hides of a node what covers the body under it', () => {
    const shoes = hiddenBody(body, [byId.get('a/shoes')!]);
    expect([...trianglesOver(Uint16Array.of(5, 8, 0xffff, 9), shoes)!]).toEqual([0, 2]);
    expect(trianglesOver(Uint16Array.of(5, 6), shoes)).toBeUndefined();
  });
});
