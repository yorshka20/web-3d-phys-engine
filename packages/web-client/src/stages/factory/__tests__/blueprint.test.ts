import type { BuildingDef, FactoryRules } from '@factory/index';
import { FactoryLayout } from '@factory/index';
import { describe, expect, it } from 'vitest';
import { type FactoryBlueprint, placeBlueprint, turnBlueprint } from '../blueprint';

// A 2 x 3 box with one output on its front row
const box = {
  id: 'box',
  footprint: [2, 3],
  inputs: [],
  outputs: [{ cell: [0, 0], dir: 2 }],
} as BuildingDef;
const rules = { buildings: new Map([[box.id, box]]), items: new Map() } as unknown as FactoryRules;

const blueprint: FactoryBlueprint = {
  anchor: { x: 0, z: 0 },
  buildings: [{ building: 'box', x: 0, z: 1, rot: 0, outputs: [] }],
  // The belt leaving the output port, then turning toward +x
  belts: [{ x: 0, z: 0, inDir: 2, outDir: 1 } as FactoryBlueprint['belts'][number]],
};

describe('factory blueprints', () => {
  it('come back to themselves after four turns', () => {
    let turned = blueprint;
    for (let i = 0; i < 4; i++) turned = turnBlueprint(turned, rules, 1);
    expect(turned).toEqual(blueprint);
  });

  it('turn buildings and belts together, so a belt stays on its port', () => {
    for (let turns = 0; turns < 4; turns++) {
      const placed = placeBlueprint(turnBlueprint(blueprint, rules, turns), rules, { x: 5, z: -3 });
      const layout = new FactoryLayout(rules);
      const [port] = layout.outputPorts(placed.buildings[0]);
      const [belt] = placed.belts;
      expect(Number.isInteger(placed.buildings[0].x)).toBe(true);
      expect(Number.isInteger(placed.buildings[0].z)).toBe(true);
      expect(belt.inDir).toBe(port.dir);
      expect([port.x + [0, 1, 0, -1][port.dir], port.z + [1, 0, -1, 0][port.dir]]).toEqual([
        belt.x,
        belt.z,
      ]);
    }
  });
});
