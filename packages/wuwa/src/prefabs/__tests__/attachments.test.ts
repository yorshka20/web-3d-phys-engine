import fs from 'node:fs';
import path from 'node:path';
import { type AnimatedModel, restWorldMatrices, type RigNode } from '@animation/rig';
import { mat4, vec3 } from 'gl-matrix';
import { describe, expect, it, vi } from 'vitest';
import type { WuwaAttachment, WuwaPreset } from '../../formats/preset';
import { wuwaAttachmentPlace, wuwaReplacedParts } from '../attachments';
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
  mesh: 'W',
  model: '_attachments/w/w.glb',
  preset: '_attachments/w/preset.json',
  skinned: false,
  shown: false,
  ...fields,
});

function worldOf(place: ReturnType<typeof wuwaAttachmentPlace>, sheathed = false): number[] {
  if (typeof place === 'string' || place.skinned) throw new Error(`no rigid place: ${place}`);
  const at = sheathed ? place.sheathed! : place.at;
  const node = at.node ?? -1;
  const world =
    node < 0 ? mat4.create() : restWorldMatrices(model).subarray(node * 16, node * 16 + 16);
  const matrix = mat4.multiply(mat4.create(), world, at.local);
  return [...mat4.getTranslation(vec3.create(), matrix)].map((v) => +v.toFixed(6));
}

describe('wuwaAttachmentPlace', () => {
  it('puts a socketed attachment at the bone times the socket transform', () => {
    const place = wuwaAttachmentPlace(
      preset,
      model,
      attachment({ socket: 'MarkCase', translation: [0, 0, 0.5] }),
    );
    expect(worldOf(place)).toEqual([0, 1.8, 0.5]);
  });

  it('puts a bone attachment on the bone, moved by its own transform', () => {
    const place = wuwaAttachmentPlace(
      preset,
      model,
      attachment({ bone: 'WeaponProp01', translation: [0.1, 0, 0] }),
    );
    expect(worldOf(place)).toEqual([0.1, 1.6, 0.1]);
  });

  it('puts one with neither on the carrier origin', () => {
    const place = wuwaAttachmentPlace(preset, model, attachment({ translation: [0, 1, 0] }));
    expect(worldOf(place)).toEqual([0, 1, 0]);
  });

  it('gives a weapon its drawn and sheathed places', () => {
    const place = wuwaAttachmentPlace(
      preset,
      model,
      attachment({
        bone: 'WeaponProp01',
        states: { drawn: { bone: 'WeaponProp01' }, sheathed: { bone: 'Bip001Head' } },
      }),
    );
    expect(worldOf(place)).toEqual([0, 1.6, 0.1]);
    expect(worldOf(place, true)).toEqual([0, 1.6, 0]);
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
  });
});

describe('wuwaReplacedParts', () => {
  it('names the carrier parts an outfit mesh draws again', () => {
    const extra: WuwaPreset = {
      ...preset,
      sections: [{ index: 0, node: '0_MI_Face', passes: ['MI_Face', 'OL_Face'], castShadow: true }],
    };
    expect(wuwaReplacedParts([{ id: 'Bangs' }, { id: 'Face' }], extra)).toEqual(['Face']);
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
      // Every attachment's files are in the set and its bones in the rig
      const glb = fs.readFileSync(path.join(root, id, `${id}.glb`));
      const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8')) as {
        nodes: { name: string }[];
      };
      const names = new Set(json.nodes.map((entry) => entry.name));
      const sockets = new Set(read.sockets?.map((socket) => socket.name));
      for (const attachment of read.attachments ?? []) {
        const label = `${id} ${attachment.id}`;
        expect(fs.existsSync(path.join(root, attachment.model)), label).toBe(true);
        expect(fs.existsSync(path.join(root, attachment.preset)), label).toBe(true);
        for (const placement of [
          attachment,
          attachment.states?.drawn,
          attachment.states?.sheathed,
        ]) {
          if (placement?.bone)
            expect(names.has(placement.bone), `${label} ${placement.bone}`).toBe(true);
          if (placement?.socket) expect(sockets.has(placement.socket), label).toBe(true);
        }
      }
    }
  });
});
