import { Primitive, type Accessor, type Document } from '@gltf-transform/core';
import { weldPrimitive } from '@gltf-transform/functions';

/**
 * Gives every normal-mapped triangle primitive that ships without TANGENT the MikkTSpace
 * tangents glTF prescribes for that case (glTF 2.0 §3.7.2.1), so its normal map perturbs along
 * the frame it was baked in. MikkTSpace works on unindexed triangles: the primitive is expanded
 * to one vertex per corner, then welded back, which splits only the vertices whose tangents
 * differ.
 */
export async function generateMissingTangents(doc: Document): Promise<void> {
  let mikktspace: typeof import('mikktspace') | undefined;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const normalTexture = prim.getMaterial()?.getNormalTextureInfo();
      if (!normalTexture || prim.getAttribute('TANGENT')) continue;
      const own = `TEXCOORD_${normalTexture.getTexCoord()}`;
      const texcoord = prim.getAttribute(own) ? own : 'TEXCOORD_0';
      if (
        prim.getMode() !== Primitive.Mode.TRIANGLES ||
        !prim.getAttribute('POSITION') ||
        !prim.getAttribute('NORMAL') ||
        !prim.getAttribute(texcoord)
      ) {
        continue;
      }
      // Loaded on first need: its WebAssembly instantiates at import, and most documents ship
      // their tangents
      mikktspace ??= await import('mikktspace');
      deindex(doc, prim);
      const tangents = mikktspace.generateTangents(
        floats(prim.getAttribute('POSITION')!),
        floats(prim.getAttribute('NORMAL')!),
        floats(prim.getAttribute(texcoord)!),
      );
      // mikktspace's handedness is the opposite of glTF's (KhronosGroup/glTF-Sample-Models#174)
      for (let i = 3; i < tangents.length; i += 4) tangents[i] *= -1;
      prim.setAttribute(
        'TANGENT',
        doc
          .createAccessor()
          .setType('VEC4')
          .setArray(tangents)
          .setBuffer(prim.getAttribute('POSITION')!.getBuffer()),
      );
      weldPrimitive(prim);
    }
  }
}

// One vertex per triangle corner, morph targets included; the primitive's own accessors are
// replaced, so a vertex stream another primitive shares is left as it was
function deindex(doc: Document, prim: Primitive): void {
  const indices = prim.getIndices();
  if (!indices) return;
  const order = indices.getArray()!;
  const expand = (source: Accessor): Accessor => {
    const array = source.getArray()!;
    const size = source.getElementSize();
    const out = new (array.constructor as new (length: number) => typeof array)(
      order.length * size,
    );
    for (let i = 0; i < order.length; i++) {
      for (let j = 0; j < size; j++) out[i * size + j] = array[order[i] * size + j];
    }
    return doc
      .createAccessor()
      .setType(source.getType())
      .setNormalized(source.getNormalized())
      .setArray(out)
      .setBuffer(source.getBuffer());
  };
  for (const attribute of prim.listAttributes()) prim.swap(attribute, expand(attribute));
  for (const target of prim.listTargets()) {
    for (const attribute of target.listAttributes()) target.swap(attribute, expand(attribute));
  }
  prim.setIndices(null);
}

function floats(accessor: Accessor): Float32Array {
  const array = accessor.getArray()!;
  if (array instanceof Float32Array) return array;
  // getElement undoes a normalized (quantized) attribute's integer encoding
  const size = accessor.getElementSize();
  const out = new Float32Array(accessor.getCount() * size);
  const element: number[] = [];
  for (let i = 0; i < accessor.getCount(); i++) out.set(accessor.getElement(i, element), i * size);
  return out;
}
