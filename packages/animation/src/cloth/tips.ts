import { mat4, vec3 } from 'gl-matrix';
import type { RigNode } from '../rig';
import { nodePaths } from '../rig';
import type { ClothChainJson, ClothJson } from './cloth';

/** The skinned vertices in the rest pose: four (node, weight) pairs and the position of each. */
export type RestSkinnedVertices = (
  visit: (
    nodes: ArrayLike<number>,
    weights: ArrayLike<number>,
    position: ArrayLike<number>,
  ) => void,
) => void;

export interface ClothTipExtension {
  // cloth.json with a particle hung below each extended tip
  json: ClothJson;
  // The new nodes, each a child of `parent`: append them to the model's nodes and to their
  // parents' children
  nodes: { parent: number; node: RigNode }[];
}

// An extension shorter than this changes nothing a collider would notice
const MIN_EXTENSION = 0.01;

// The depth along the bone of the mesh's last band, whose middle the hem particle takes
const HEM_BAND = 0.01;

/**
 * A chain's particles are its joints, so a garment's mesh past the last joint (a skirt's hem
 * hanging below its last bone) has no particle: nothing keeps it out of a collider. Each tip bone
 * whose vertices reach past its joint gets a particle where they end, a child node the tip bone
 * then points at: the hem collides, and turns with the bone as before.
 */
export function extendClothTips(
  json: ClothJson,
  nodes: readonly RigNode[],
  roots: readonly number[],
  rest: Float32Array,
  vertices: RestSkinnedVertices,
): ClothTipExtension {
  const paths = nodePaths(nodes, roots);
  const at = (node: number) =>
    vec3.fromValues(rest[node * 16 + 12], rest[node * 16 + 13], rest[node * 16 + 14]);

  interface Tip {
    cloth: number;
    local: number; // index in the cloth's nodes
    node: number;
    joint: vec3;
    direction: vec3; // along the bone into the tip, unit
    reach: number;
    // The vertices it carries, for the second pass: where they are and how far along the bone
    positions: number[];
    along: number[];
  }
  const tips = new Map<number, Tip>(); // by node
  json.cloths.forEach((cloth, c) => {
    const hasChild = new Set(cloth.parents.filter((p) => p >= 0));
    cloth.nodes.forEach((path, i) => {
      const parent = cloth.parents[i];
      if (parent < 0 || hasChild.has(i)) return;
      const node = paths.get(path);
      const parentNode = paths.get(cloth.nodes[parent]);
      if (node === undefined || parentNode === undefined) return;
      const joint = at(node);
      const direction = vec3.sub(vec3.create(), joint, at(parentNode));
      if (vec3.length(direction) < 1e-6) return;
      vec3.normalize(direction, direction);
      tips.set(node, {
        cloth: c,
        local: i,
        node,
        joint,
        direction,
        reach: 0,
        positions: [],
        along: [],
      });
    });
  });

  const offset = vec3.create();
  vertices((vNodes, vWeights, position) => {
    let dominant = -1;
    let weight = 0;
    for (let k = 0; k < 4; k++) {
      if (vWeights[k] > weight) {
        weight = vWeights[k];
        dominant = vNodes[k];
      }
    }
    const tip = tips.get(dominant);
    if (!tip) return;
    vec3.sub(offset, position as vec3, tip.joint);
    const along = vec3.dot(offset, tip.direction);
    tip.reach = Math.max(tip.reach, along);
    tip.positions.push(position[0], position[1], position[2]);
    tip.along.push(along);
  });

  const out: ClothJson = { ...json, cloths: [...json.cloths] };
  const added: ClothTipExtension['nodes'] = [];
  const inverse = mat4.create();
  const end = vec3.create();
  for (const tip of tips.values()) {
    if (tip.reach < MIN_EXTENSION) continue;
    const cloth = (out.cloths[tip.cloth] =
      out.cloths[tip.cloth] === json.cloths[tip.cloth]
        ? copyChain(json.cloths[tip.cloth])
        : out.cloths[tip.cloth]);
    // The hem is where the mesh ends, the middle of its last band, not the bone's line carried
    // on: a panel curving in below its last joint would leave the line, and a collider kept off
    // the line could still reach the panel
    vec3.zero(end);
    let count = 0;
    tip.along.forEach((along, k) => {
      if (along < tip.reach - HEM_BAND) return;
      end[0] += tip.positions[k * 3];
      end[1] += tip.positions[k * 3 + 1];
      end[2] += tip.positions[k * 3 + 2];
      count++;
    });
    vec3.scale(end, end, 1 / count);
    mat4.invert(inverse, rest.subarray(tip.node * 16, tip.node * 16 + 16));
    vec3.transformMat4(end, end, inverse);
    const name = `${nodes[tip.node].name}~hem`;
    added.push({
      parent: tip.node,
      node: {
        name,
        translation: [end[0], end[1], end[2]],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
        children: [],
      },
    });
    const i = tip.local;
    cloth.nodes.push(`${cloth.nodes[i]}/${name}`);
    cloth.parents.push(i);
    cloth.radius.push(cloth.radius[i]);
    cloth.gravity?.push(cloth.gravity[i]);
    cloth.drag?.push(cloth.drag[i]);
    cloth.restore?.push(cloth.restore[i]);
    cloth.clampAngle?.push(cloth.clampAngle[i]);
    cloth.worldMove.push(cloth.worldMove[i]);
    cloth.worldRotation.push(cloth.worldRotation[i]);
    cloth.stiffness.push(cloth.stiffness[i]);
  }
  return { json: out, nodes: added };
}

function copyChain(cloth: ClothChainJson): ClothChainJson {
  return {
    ...cloth,
    nodes: [...cloth.nodes],
    parents: [...cloth.parents],
    radius: [...cloth.radius],
    gravity: cloth.gravity && [...cloth.gravity],
    drag: cloth.drag && [...cloth.drag],
    restore: cloth.restore && [...cloth.restore],
    clampAngle: cloth.clampAngle && [...cloth.clampAngle],
    worldMove: [...cloth.worldMove],
    worldRotation: [...cloth.worldRotation],
    stiffness: [...cloth.stiffness],
  };
}
