import { describe, expect, it } from 'vitest';
import { batchKey, dataKey, instanceKey } from '../drawOwnership';

describe('draw ownership', () => {
  it("gives a draw's transform slot to its entity, and a preload's to its asset", () => {
    expect(instanceKey({ entityId: 7, assetId: 'a' }, 'u').owner).toBe('entity:7');
    expect(instanceKey({ entityId: -1, assetId: 'a' }, 'u').owner).toBe('asset:a');
  });

  it('gives geometry and materials to the asset, else the entity, else no one', () => {
    expect(dataKey({ entityId: 7, assetId: 'a' }, 'g').owner).toBe('asset:a');
    expect(dataKey({ entityId: 7 }, 'g').owner).toBe('entity:7');
    expect(dataKey({}, 'm').owner).toBeUndefined();
  });

  it("gives a particle batch's buffers to its effect entity", () => {
    expect(batchKey({ batchKey: 'b', entityId: 3 })).toEqual({ key: 'b', owner: 'entity:3' });
    expect(batchKey({ batchKey: 'b', entityId: -1 }).owner).toBeUndefined();
  });
});
