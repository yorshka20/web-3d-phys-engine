import type { ParticleEffectResources, ParticleMaterial } from '@renderer/assets/vfx/resources';
import type { GeometryData } from '@renderer/geometry/GeometryFactory';
import { describe, expect, it } from 'vitest';
import { ParticleEffectSimulation } from '../ParticleEffectSimulation';
import { effect, run, system } from './fixtures';

const material = (key: string) => ({ material: {} as ParticleMaterial, materialKey: key });
const geometry = {} as GeometryData;

describe('mesh particle submeshes', () => {
  it('draws each submesh with its own material, all from the same particles', () => {
    const resources: ParticleEffectResources = {
      materials: { a: material('a'), b: material('b') },
      meshes: {
        'meshes/m.glb': [
          { geometryId: 'm', geometry },
          { geometryId: 'm#1', geometry },
        ],
      },
    };
    const base = system();
    const fx = effect(
      system({
        emission: {
          ...base.emission,
          bursts: [
            { time: 0, count: { kind: 'const', value: 3 }, cycles: 1, interval: 0, probability: 1 },
          ],
        },
        renderer: {
          ...base.renderer,
          mode: 'mesh',
          mesh: 'meshes/m.glb',
          material: 'a',
          submeshMaterials: ['b'],
        },
      }),
    );
    const sim = run(new ParticleEffectSimulation(fx, resources, 'e', -1), 0.1, 60);
    expect(sim.batches.map((b) => [b.batchKey, b.materialKey, b.meshGeometryId])).toEqual([
      ['e:0', 'a', 'm'],
      ['e:0:1', 'b', 'm#1'],
    ]);
    expect(sim.batches[1].instances).toBe(sim.batches[0].instances);
    expect(sim.batches[1].count).toBe(sim.batches[0].count);
  });
});
