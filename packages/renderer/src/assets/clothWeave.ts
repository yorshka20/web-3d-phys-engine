import { attachClothRig, type ClothJson, type ClothRig } from '@animation/cloth/cloth';
import { fitClothRadii } from '@animation/cloth/radii';
import { extendClothTips } from '@animation/cloth/tips';
import { weaveCloth } from '@animation/cloth/weave';
import { blendMatrices, restWorldMatrices } from '@animation/rig';
import { mat4 } from 'gl-matrix';
import type { GeometryData } from '../geometry/GeometryFactory';
import { createGltfVertexBufferLayout } from '../webGPU/core/pipeline/vertexLayouts';
import type { GLTFModel, GLTFSkin } from './GltfModel';

const LAYOUT = createGltfVertexBufferLayout();
const STRIDE = Number(LAYOUT.arrayStride) / 4;
const offsetOf = (location: number) =>
  Array.from(LAYOUT.attributes).find((a) => a.shaderLocation === location)!.offset / 4;
const JOINTS = offsetOf(5);
const WEIGHTS = offsetOf(6);

// The cloth.json a model was bound with: the model's nodes, skins and vertices carry what
// binding added to it, so binding it again reads this rather than adding it twice
const boundJson = new WeakMap<GLTFModel, ClothJson>();

// Each skinned glTF geometry of the model with the skin it is drawn with; a geometry two skins
// draw is left out, as its joint indices mean different nodes in each
function skinnedGeometries(model: GLTFModel): Map<GeometryData, GLTFSkin> {
  const out = new Map<GeometryData, GLTFSkin | null>();
  for (const instance of model.instances) {
    const skin = instance.skinIndex === undefined ? undefined : model.skins?.[instance.skinIndex];
    if (!skin) continue;
    for (const primitive of model.meshes[instance.meshIndex].primitives) {
      const geometry = primitive.geometry;
      if (geometry.vertexFormat !== 'gltf') continue;
      const known = out.get(geometry);
      out.set(geometry, known === undefined || known === skin ? skin : null);
    }
  }
  return new Map([...out].filter((e): e is [GeometryData, GLTFSkin] => e[1] !== null));
}

/**
 * Bind cloth.json to a model, read against its skin: each chain tip whose mesh hangs past it
 * gets a particle where the mesh ends (animation's extendClothTips), and with `weave` the
 * garments are woven (animation's weaveCloth): the virtual bones join the model as derived nodes
 * and the skins as joints, and the garments' vertices are rebound onto them. Must run before the
 * model's geometry is uploaded and its skeleton built.
 */
export function attachSkinnedClothRig(
  model: GLTFModel,
  source: ClothJson,
  options: { weave: boolean },
): ClothRig {
  const known = boundJson.get(model);
  if (known) return attachClothRig(model, known);
  if (!model.nodes || !model.roots) return attachClothRig(model, source);
  const geometries = skinnedGeometries(model);
  const nodes = [0, 0, 0, 0];
  const weights = [0, 0, 0, 0];
  const position = [0, 0, 0];
  const read = (geometry: GeometryData, skin: GLTFSkin, v: number) => {
    const floats = geometry.vertices;
    const ints = new Uint32Array(floats.buffer, floats.byteOffset, floats.length);
    const base = v * STRIDE;
    for (let k = 0; k < 4; k++) {
      weights[k] = floats[base + WEIGHTS + k];
      nodes[k] = weights[k] > 0 ? skin.joints[ints[base + JOINTS + k]] : -1;
    }
    for (let k = 0; k < 3; k++) position[k] = floats[base + k];
  };
  const visitAll = (visit: (n: number[], w: number[], p: number[]) => void) => {
    for (const [geometry, skin] of geometries) {
      for (let v = 0; v < geometry.vertexCount; v++) {
        read(geometry, skin, v);
        visit(nodes, weights, position);
      }
    }
  };

  const tips = extendClothTips(
    source,
    model.nodes,
    model.roots,
    restWorldMatrices(model),
    visitAll,
  );
  for (const { parent, node } of tips.nodes) {
    model.nodes[parent].children.push(model.nodes.length);
    model.nodes.push(node);
  }
  const bind = (json: ClothJson) => {
    const derived = new Map(
      (model.derivedNodes ?? []).map((d) => [model.nodes![d.node].name, d.node]),
    );
    const fitted = fitClothRadii(
      json,
      model.nodes!,
      model.roots!,
      restWorldMatrices(model),
      visitAll,
      derived,
    );
    boundJson.set(model, fitted);
    return attachClothRig(model, fitted);
  };
  const json = tips.json;
  if (!options.weave) return bind(json);

  const woven = weaveCloth(json, model.nodes, model.roots, visitAll);
  if (woven.nodes.length === 0) return bind(json);

  model.nodes.push(...woven.nodes);
  model.derivedNodes = woven.derived;
  const derivedOf = new Map(woven.derived.map((d) => [d.node, d]));

  // A node's joint index in `skin`, a virtual bone joining it the first time a vertex needs it:
  // its bind matrix the blend of its sources' (-1 when the skin binds neither source)
  const jointMaps = new Map<GLTFSkin, Map<number, number>>();
  const bindA = mat4.create();
  const bindB = mat4.create();
  const jointOf = (skin: GLTFSkin, node: number): number => {
    let map = jointMaps.get(skin);
    if (!map) jointMaps.set(skin, (map = new Map(skin.joints.map((n, j) => [n, j]))));
    const known = map.get(node);
    if (known !== undefined) return known;
    const d = derivedOf.get(node);
    const ja = d && map.get(d.a);
    const jb = d && map.get(d.b);
    if (!d || ja === undefined || jb === undefined) return -1;
    const ib = skin.inverseBindMatrices;
    mat4.invert(bindA, ib.subarray(ja * 16, ja * 16 + 16));
    mat4.invert(bindB, ib.subarray(jb * 16, jb * 16 + 16));
    const inverseBind = mat4.invert(mat4.create(), blendMatrices(bindA, bindA, bindB, d.t))!;
    const joint = skin.joints.length;
    skin.joints.push(node);
    const grown = new Float32Array(ib.length + 16);
    grown.set(ib);
    grown.set(inverseBind, ib.length);
    skin.inverseBindMatrices = grown;
    map.set(node, joint);
    return joint;
  };

  for (const [geometry, skin] of geometries) {
    const floats = geometry.vertices;
    const ints = new Uint32Array(floats.buffer, floats.byteOffset, floats.length);
    for (let v = 0; v < geometry.vertexCount; v++) {
      read(geometry, skin, v);
      if (!woven.reweight(nodes, weights)) continue;
      const joints = nodes.map((node, k) => (weights[k] > 0 ? jointOf(skin, node) : 0));
      if (joints.some((j, k) => j < 0 && weights[k] > 0)) continue;
      const base = v * STRIDE;
      for (let k = 0; k < 4; k++) {
        ints[base + JOINTS + k] = Math.max(joints[k], 0);
        floats[base + WEIGHTS + k] = weights[k];
      }
    }
  }
  return bind(woven.json);
}
