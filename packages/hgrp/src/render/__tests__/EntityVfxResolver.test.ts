import { describe, expect, it, vi } from 'vitest';
import type {
  FrameData,
  ParticleBatch,
  RenderData,
  RenderMaterialOverride,
} from '@renderer/frame/types';
import { createHGRPMaterialFromPreset, HGRPMaterialDescriptor } from '../material';
import { MaterialFamilies } from '@renderer/webGPU/core/materialFamily';
import { ResourceGraph } from '@renderer/webGPU/core/resourceGraph';
import { createHGRPMaterialFamily } from '../family';
import { EntityVfxResolver } from '@renderer/webGPU/renderer/frame/EntityVfxResolver';

// The HGRP family's layout tables read the WebGPU flag constants at import
vi.hoisted(() => {
  Object.assign(globalThis, { GPUShaderStage: { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 } });
});

const families = new MaterialFamilies([createHGRPMaterialFamily()]);

function override(partial: Partial<RenderMaterialOverride>): RenderMaterialOverride {
  return { keywords: [], floats: {}, vectors: {}, textures: {}, ...partial };
}

const cloth = createHGRPMaterialFromPreset(
  'c',
  'cloth',
  {
    shader: 'HGRP/CharacterNPR',
    textures: {},
    floats: {},
    ints: {},
    colors: {},
  },
  (file) => file,
);

const sheet = createHGRPMaterialFromPreset(
  'fx',
  'sheet',
  {
    shader: 'HGRP/Effect/VFXBaseV2',
    textures: {},
    floats: { _SurfaceType: 1, _SrcBlend: 1, _DstBlend: 10, _BlendMode: 1 },
    ints: {},
    colors: {},
  },
  (file) => file,
);

function draw(partial: Partial<RenderData>): RenderData {
  return {
    entityId: 1,
    type: 'gltf',
    geometryId: 'geo',
    uniformKey: 'slot',
    skinKey: 'skin',
    material: cloth,
    materialKey: cloth.materialKey,
    renderOrder: 0,
    castShadow: true,
    ...partial,
  } as RenderData;
}

const NO_TEXTURES = { has: () => false, load: async () => {} };

const frame = (renderables: RenderData[], particles: ParticleBatch[] = []) =>
  ({ renderables, particles, instances: [] }) as unknown as FrameData;

describe('EntityVfxResolver', () => {
  it('gives a particle batch under an override a material of its own', async () => {
    const plain = { batchKey: 'e:0', entityId: 3, material: sheet, materialKey: sheet.materialKey };
    const curved = {
      ...plain,
      batchKey: 'e:1',
      override: override({ floats: { _TintColorAlpha: 0.25 } }),
    };
    const input = frame([], [plain, curved] as unknown as ParticleBatch[]);
    const { particles } = await new EntityVfxResolver(
      NO_TEXTURES,
      new ResourceGraph(),
      families,
    ).resolve(input);
    expect(particles[0]).toBe(plain);
    expect(particles[1].materialKey).toBe('hgrp_fx_sheet#vfx:e:1');
    expect((particles[1].material as HGRPMaterialDescriptor).floats._TintColorAlpha).toBe(0.25);
    expect(particles[1].override).toBeUndefined();
    expect(sheet.floats._TintColorAlpha).toBeUndefined();
  });

  it('leaves a frame without entity VFX as it is', async () => {
    const input = frame([draw({})]);
    expect(
      await new EntityVfxResolver(NO_TEXTURES, new ResourceGraph(), families).resolve(input),
    ).toBe(input);
  });

  it('gives an overridden draw its own material and draws the overlays after it on its geometry', async () => {
    const other = draw({ uniformKey: 'other' });
    const input = frame([
      draw({
        vfx: {
          key: 'e1',
          override: override({ keywords: ['VFX_CHARACTER_DISSOLVE'], floats: { _UseDissolve: 1 } }),
          overlays: [
            { materialKey: sheet.materialKey, material: sheet, override: override({}) },
            {
              materialKey: sheet.materialKey,
              material: sheet,
              override: override({ floats: { _TintColorAlpha: 0.5 } }),
            },
          ],
        },
      }),
      other,
    ]);
    const { renderables } = await new EntityVfxResolver(
      NO_TEXTURES,
      new ResourceGraph(),
      families,
    ).resolve(input);

    expect(renderables.map((r) => r.materialKey)).toEqual([
      'hgrp_c_cloth#vfx:e1',
      'hgrp_fx_sheet#vfx:e1/0',
      'hgrp_fx_sheet#vfx:e1/1',
      'hgrp_c_cloth',
    ]);
    const [host, first, second, untouched] = renderables;
    expect((host.material as HGRPMaterialDescriptor).customShaderId).toBe(
      'hgrp_npr_shader+characterDissolve',
    );
    for (const overlay of [first, second]) {
      expect([overlay.geometryId, overlay.uniformKey, overlay.skinKey]).toEqual([
        'geo',
        'slot',
        'skin',
      ]);
      expect((overlay.material as HGRPMaterialDescriptor).alphaMode).toBe('blend');
      expect(overlay.vfx).toBeUndefined();
    }
    expect((second.material as HGRPMaterialDescriptor).floats._TintColorAlpha).toBe(0.5);
    expect(untouched).toBe(other);
    // The shared base materials are never written
    expect(cloth.customShaderId).toBe('hgrp_npr_shader');
    expect(sheet.floats._TintColorAlpha).toBeUndefined();
  });

  it("releases a derived material's record with the entity that derived it", async () => {
    const graph = new ResourceGraph();
    const textures = { has: () => true, load: async () => {} };
    const resolver = new EntityVfxResolver(textures, graph, families);
    const dissolving = (textures: Record<string, string>) =>
      frame([draw({ vfx: { key: 'e1', override: override({ textures }), overlays: [] } })]);
    const keyOf = async (input: FrameData) => (await resolver.resolve(input)).renderables[0];

    await keyOf(dissolving({ _DissolveTex: 'a.png' }));
    const changed = await keyOf(dissolving({ _DissolveTex: 'b.png' }));
    expect(changed.materialKey).toBe('hgrp_c_cloth#vfx:e1~1');
    expect(graph.has('hgrp_c_cloth#vfx:e1~1')).toBe(true);

    graph.release('entity:1');
    graph.collect();
    expect(graph.has('hgrp_c_cloth#vfx:e1')).toBe(false);
    expect(graph.has('hgrp_c_cloth#vfx:e1~1')).toBe(false);
    // A later entity starts the key's texture-set history afresh
    expect((await keyOf(dissolving({ _DissolveTex: 'c.png' }))).materialKey).toBe(
      'hgrp_c_cloth#vfx:e1',
    );
  });
});
