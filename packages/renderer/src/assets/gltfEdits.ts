import type { Document, Node } from '@gltf-transform/core';

/**
 * Edits applied to a glTF document before it is registered: a variant of a model that ships
 * as the differences to it rather than as a second file (an HGRP weapon's max refinement,
 * scripts/hgrp/convert.mjs writeRefinedVariant). Nodes are addressed by name.
 */
export interface GLTFDocumentEdits {
  // Per node: material name -> the material that replaces it on that node's primitives. The
  // replacement is a material of that name, which the loader's material resolver fills.
  materials?: Record<string, Record<string, string>>;
  // Nodes removed with their subtrees
  removedNodes?: readonly string[];
}

export function applyGLTFDocumentEdits(doc: Document, edits: GLTFDocumentEdits): void {
  const root = doc.getRoot();
  const nodes = new Map(root.listNodes().map((node) => [node.getName(), node]));
  const nodeNamed = (name: string): Node => {
    const node = nodes.get(name);
    if (!node) throw new Error(`glTF edits: no node ${name}`);
    return node;
  };
  const materials = new Map(root.listMaterials().map((material) => [material.getName(), material]));
  for (const [nodeName, swaps] of Object.entries(edits.materials ?? {})) {
    for (const primitive of nodeNamed(nodeName).getMesh()?.listPrimitives() ?? []) {
      const to = swaps[primitive.getMaterial()?.getName() ?? ''];
      if (to === undefined) continue;
      let material = materials.get(to);
      if (!material) {
        material = doc.createMaterial(to);
        materials.set(to, material);
      }
      primitive.setMaterial(material);
    }
  }
  for (const name of edits.removedNodes ?? []) {
    const stack = [nodeNamed(name)];
    while (stack.length > 0) {
      const node = stack.pop()!;
      stack.push(...node.listChildren());
      node.dispose();
    }
  }
}
