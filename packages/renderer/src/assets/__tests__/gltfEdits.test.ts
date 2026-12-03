import { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { applyGLTFDocumentEdits } from '../gltfEdits';

function weapon() {
  const doc = new Document();
  const base = doc.createMaterial('M_base');
  const placeholder = doc.createMaterial('M_placeholder');
  const blade = doc
    .createNode('S_blade')
    .setMesh(
      doc
        .createMesh()
        .addPrimitive(doc.createPrimitive().setMaterial(base))
        .addPrimitive(doc.createPrimitive().setMaterial(placeholder)),
    );
  const fx = doc.createNode('P_fx').addChild(doc.createNode('S_fx'));
  const top = doc.createNode('wpn').addChild(blade).addChild(fx);
  doc.createScene().addChild(top);
  return { doc, blade };
}

describe('applyGLTFDocumentEdits', () => {
  it('swaps materials per node and removes subtrees', () => {
    const { doc, blade } = weapon();
    applyGLTFDocumentEdits(doc, {
      materials: { S_blade: { M_base: 'M_refined' } },
      removedNodes: ['P_fx'],
    });
    const names = blade
      .getMesh()!
      .listPrimitives()
      .map((primitive) => primitive.getMaterial()?.getName());
    expect(names).toEqual(['M_refined', 'M_placeholder']);
    expect(
      doc
        .getRoot()
        .listNodes()
        .map((node) => node.getName()),
    ).toEqual(['S_blade', 'wpn']);
  });

  it('refuses a node the model does not have', () => {
    const { doc } = weapon();
    expect(() => applyGLTFDocumentEdits(doc, { removedNodes: ['P_missing'] })).toThrow(
      /no node P_missing/,
    );
  });
});
