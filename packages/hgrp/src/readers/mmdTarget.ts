import type { MmdTarget, MmdTwist } from '@animation/mmd/retarget';
import type { AnimatedModel } from '@animation/rig';

// MMD bone → the character skeleton's node name (3ds Max Biped naming); `S` is the side
const BODY: [mmd: string, node: string][] = [
  // The last bone of the trunk chain: its world rotation carries every one above it
  ['グルーブ2', 'Bip001'],
  ['下半身', 'Bip001_Pelvis'],
  ['上半身', 'Bip001_Spine'],
  ['上半身1', 'Bip001_Spine1'],
  ['上半身2', 'Bip001_Spine2'],
  ['首', 'Bip001_Neck'],
  ['頭', 'Bip001_Head'],
];

const SIDE: [mmd: string, node: string][] = [
  ['肩', 'Bip001_S_Clavicle'],
  ['腕', 'Bip001_S_UpperArm'],
  ['ひじ', 'Bip001_S_Forearm'],
  ['手首', 'Bip001_S_Hand'],
  ['親指０', 'Bip001_S_Finger0'],
  ['親指１', 'Bip001_S_Finger01'],
  ['親指２', 'Bip001_S_Finger02'],
  ['人指１', 'Bip001_S_Finger1'],
  ['人指２', 'Bip001_S_Finger11'],
  ['人指３', 'Bip001_S_Finger12'],
  ['中指１', 'Bip001_S_Finger2'],
  ['中指２', 'Bip001_S_Finger21'],
  ['中指３', 'Bip001_S_Finger22'],
  ['薬指１', 'Bip001_S_Finger3'],
  ['薬指２', 'Bip001_S_Finger31'],
  ['薬指３', 'Bip001_S_Finger32'],
  ['小指１', 'Bip001_S_Finger4'],
  ['小指２', 'Bip001_S_Finger41'],
  ['小指３', 'Bip001_S_Finger42'],
  // The deform legs carry the IK's result
  ['足D', 'Bip001_S_Thigh'],
  ['ひざD', 'Bip001_S_Calf'],
  ['足首D', 'Bip001_S_Foot'],
  ['足先EX', 'Bip001_S_Toe0'],
];

// Joints that only place the proxy's IK legs
const SIDE_ANCHORS: [mmd: string, node: string][] = [
  ['足', 'Bip001_S_Thigh'],
  ['ひざ', 'Bip001_S_Calf'],
  ['足首', 'Bip001_S_Foot'],
  ['つま先', 'Bip001_S_Toe0Nub'],
];

// The Biped twist links of each limb segment (from → to: `S` the side), with the share of the
// segment's roll each takes. The shares are the ones the game's own clips key on these bones:
// against the upper arm's and the thigh's roll they keep 1/3 and 2/3 (a least-squares fit over
// aglina's clips), the even split of two links.
const TWISTS: [from: string, to: string, links: string[]][] = [
  ['Bip001_S_UpperArm', 'Bip001_S_Forearm', ['Bip001_SUpArmTwist', 'Bip001_SUpArmTwist1']],
  ['Bip001_S_Forearm', 'Bip001_S_Hand', ['Bip001_S_ForeTwist', 'Bip001_S_ForeTwist1']],
  ['Bip001_S_Thigh', 'Bip001_S_Calf', ['Bip001_SThighTwist', 'Bip001_SThighTwist1']],
  ['Bip001_S_Calf', 'Bip001_S_Foot', ['Bip001_SCalfTwist', 'Bip001_SCalfTwist1']],
];

/**
 * The character skeleton as an MMD motion's target, or undefined when the model lacks the
 * skeleton's core (a prop, a creature).
 */
export function hgrpMmdTarget(model: AnimatedModel): MmdTarget | undefined {
  const byName = new Map((model.nodes ?? []).map((node, i) => [node.name, i]));
  const bones = new Map<string, number>();
  const anchors = new Map<string, number>();
  const add = (into: Map<string, number>, mmd: string, node: string) => {
    const index = byName.get(node);
    if (index !== undefined) into.set(mmd, index);
  };
  for (const [mmd, node] of BODY) add(bones, mmd, node);
  for (const [s, side] of [
    ['左', 'L'],
    ['右', 'R'],
  ] as const) {
    for (const [mmd, node] of SIDE) add(bones, `${s}${mmd}`, node.replace('_S_', `_${side}_`));
    for (const [mmd, node] of SIDE_ANCHORS)
      add(anchors, `${s}${mmd}`, node.replace('_S_', `_${side}_`));
  }
  const twists: MmdTwist[] = [];
  for (const side of ['L', 'R']) {
    const named = (node: string) =>
      byName.get(node.replace('_S_', `_${side}_`).replace('Bip001_S', `Bip001_${side}`));
    for (const [from, to, links] of TWISTS) {
      const ends = [named(from), named(to)];
      const nodes = links.map(named);
      if (ends.includes(undefined) || nodes.includes(undefined)) continue;
      nodes.forEach((node, k) =>
        twists.push({
          node: node!,
          from: ends[0]!,
          to: ends[1]!,
          share: (k + 1) / (links.length + 1),
        }),
      );
    }
  }
  const required = ['グルーブ2', '下半身', '左足D', '右足D'];
  if (required.some((name) => !bones.has(name)) || !anchors.has('左足') || !anchors.has('右足')) {
    return undefined;
  }
  return { model, bones, anchors, rootBone: 'グルーブ2', twists };
}
