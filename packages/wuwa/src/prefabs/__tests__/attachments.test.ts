import fs from 'node:fs';
import path from 'node:path';
import { type AnimatedModel, restWorldMatrices, type RigNode } from '@animation/rig';
import { mat4, vec3 } from 'gl-matrix';
import { describe, expect, it, vi } from 'vitest';
import type { WuwaAttachment, WuwaPreset } from '../../formats/preset';
import { wuwaAttachmentPlace } from '../attachments';
import { setWuwaPartVisible, wuwaParts } from '../parts';

const node = (
  name: string,
  children: number[] = [],
  translation: [number, number, number] = [0, 0, 0],
): RigNode => ({ name, translation, rotation: [0, 0, 0, 1], scale: [1, 1, 1], children });

// Root -> Bip001Head (1.6 m up) -> WeaponProp01 (0.1 m forward), then two section nodes
const model: AnimatedModel = {
  nodes: [
    node('Root', [1]),
    node('Bip001Head', [2], [0, 1.6, 0]),
    node('WeaponProp01', [], [0, 0, 0.1]),
    node('0_MI_Bangs'),
    node('1_MI_Face'),
  ],
  roots: [0, 3, 4],
  meshes: [{}, {}],
  instances: [
    { meshIndex: 0, node: 3 },
    { meshIndex: 1, node: 4 },
  ],
};

const preset: WuwaPreset = {
  schemaVersion: 2,
  character: 'Test',
  sections: [
    { index: 0, node: '0_MI_Bangs', passes: ['MI_Bangs'], castShadow: true },
    { index: 1, node: '1_MI_Face', passes: ['MI_Face'], castShadow: true },
  ],
  materials: {},
  sockets: [
    {
      name: 'MarkCase',
      bone: 'Bip001Head',
      translation: [0, 0.2, 0],
      rotation: [0, 0, 0, -1],
      scale: [1, 1, 1],
    },
  ],
  parts: [
    { id: 'Bangs', nodes: ['0_MI_Bangs'], hideable: true },
    { id: 'Face', nodes: ['1_MI_Face'], hideable: false },
  ],
};

const attachment = (fields: Partial<WuwaAttachment>): WuwaAttachment => ({
  id: 'weapon',
  kind: 'weapon',
  model: '_attachments/w/w.glb',
  skinned: false,
  ...fields,
});

function worldOf(place: ReturnType<typeof wuwaAttachmentPlace>): vec3 {
  if (typeof place === 'string' || place.skinned) throw new Error(`no rigid place: ${place}`);
  const world = restWorldMatrices(model).subarray(place.node * 16, place.node * 16 + 16);
  const matrix = mat4.multiply(mat4.create(), world, place.local);
  return mat4.getTranslation(vec3.create(), matrix);
}

describe('wuwaAttachmentPlace', () => {
  it('puts a socketed attachment at the bone times the socket transform', () => {
    const at = worldOf(wuwaAttachmentPlace(preset, model, attachment({ socket: 'MarkCase' })));
    expect([...at].map((v) => +v.toFixed(6))).toEqual([0, 1.8, 0]);
  });

  it('puts a bone attachment on the bone', () => {
    const at = worldOf(wuwaAttachmentPlace(preset, model, attachment({ bone: 'WeaponProp01' })));
    expect([...at].map((v) => +v.toFixed(6))).toEqual([0, 1.6, 0.1]);
  });

  it('places a skinned attachment at the carrier origin', () => {
    expect(wuwaAttachmentPlace(preset, model, attachment({ skinned: true }))).toEqual({
      skinned: true,
    });
  });

  it('says why an attachment has no place', () => {
    expect(wuwaAttachmentPlace(preset, model, attachment({ socket: 'Nope' }))).toBe(
      'no socket Nope',
    );
    expect(wuwaAttachmentPlace(preset, model, attachment({ bone: 'Nope' }))).toBe('no bone Nope');
    expect(typeof wuwaAttachmentPlace(preset, model, attachment({}))).toBe('string');
  });
});

describe('wuwaParts', () => {
  it('finds the mesh instances of each part', () => {
    expect(wuwaParts(preset, model)).toEqual([
      { id: 'Bangs', hideable: true, instances: [0] },
      { id: 'Face', hideable: false, instances: [1] },
    ]);
  });

  it('hides a hideable part and refuses the face', () => {
    const [bangs, face] = wuwaParts(preset, model);
    const render = { setInstanceVisible: vi.fn() };
    setWuwaPartVisible(render as never, bangs, false);
    expect(render.setInstanceVisible).toHaveBeenCalledWith(0, false);
    expect(() => setWuwaPartVisible(render as never, face, false)).toThrow();
  });

  // The cooked set, where it is present: every part names a section of the preset
  const root = path.resolve(__dirname, '../../../../web-client/assets/wuwa');
  const cooked = fs.existsSync(root)
    ? fs
        .readdirSync(root)
        .filter((id) => !id.startsWith('_') && fs.existsSync(path.join(root, id, 'preset.json')))
    : [];
  it.skipIf(cooked.length === 0)('matches the cooked presets', () => {
    for (const id of cooked) {
      const read = JSON.parse(
        fs.readFileSync(path.join(root, id, 'preset.json'), 'utf8'),
      ) as WuwaPreset;
      const sections = new Set(read.sections.map((section) => section.node));
      expect(read.parts, id).toBeDefined();
      for (const part of read.parts ?? []) {
        for (const name of part.nodes) expect(sections.has(name), `${id} ${name}`).toBe(true);
      }
      const bones = new Set(read.sockets?.map((socket) => socket.bone));
      expect(bones.size, id).toBeGreaterThan(0);
    }
  });
});
