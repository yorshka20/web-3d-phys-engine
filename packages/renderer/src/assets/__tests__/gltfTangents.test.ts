import { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { generateMissingTangents } from '../gltfTangents';

// A unit quad on the xz plane, u along +x and v along +z, indexed as two triangles
function quad(doc: Document, normalMapped: boolean) {
  const buffer = doc.createBuffer();
  const accessor = (type: 'VEC2' | 'VEC3' | 'SCALAR', array: Float32Array | Uint16Array) =>
    doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const material = doc.createMaterial();
  if (normalMapped) material.setNormalTexture(doc.createTexture());
  const prim = doc
    .createPrimitive()
    .setAttribute(
      'POSITION',
      accessor('VEC3', new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1])),
    )
    .setAttribute(
      'NORMAL',
      accessor('VEC3', new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0])),
    )
    .setAttribute('TEXCOORD_0', accessor('VEC2', new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])))
    .setIndices(accessor('SCALAR', new Uint16Array([0, 2, 1, 0, 3, 2])))
    .setMaterial(material);
  doc.createMesh().addPrimitive(prim);
  return prim;
}

describe('generateMissingTangents', () => {
  it('gives a normal-mapped primitive glTF tangents and keeps it welded', async () => {
    const doc = new Document();
    const prim = quad(doc, true);
    await generateMissingTangents(doc);
    const tangent = prim.getAttribute('TANGENT')!;
    expect(prim.getAttribute('POSITION')!.getCount()).toBe(4);
    expect(prim.getIndices()!.getCount()).toBe(6);
    for (let i = 0; i < tangent.getCount(); i++) {
      // Along +u; the bitangent cross(N, T) * w = -z points to decreasing v, so w = 1
      expect(tangent.getElement(i, [])).toEqual([1, 0, 0, 1].map((x) => expect.closeTo(x, 5)));
    }
  });

  it('leaves a primitive without a normal map alone', async () => {
    const doc = new Document();
    const prim = quad(doc, false);
    await generateMissingTangents(doc);
    expect(prim.getAttribute('TANGENT')).toBeNull();
  });
});
