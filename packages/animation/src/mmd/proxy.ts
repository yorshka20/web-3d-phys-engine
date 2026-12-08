import { vec3 } from 'gl-matrix';
import { MMD_SEMI_STANDARD, type MmdBoneDef } from './skeleton';

/**
 * The leg height (the thigh joint's height above the floor) of the semi-standard model the
 * motion scale is referred to, in MMD units. Motion translations are scaled by the target's
 * leg height over this, so a motion's steps and squats fit the target's legs.
 */
export const MMD_REFERENCE_LEG_HEIGHT = 11.82;

export interface MmdProxyBone {
  name: string;
  parent: number; // -1 for the root
  children: number[];
  // Rest position in the proxy's space: MMD's axes (z mirrored from the target's), metres
  rest: vec3;
  afterIk: boolean;
  append?: { bone: number; ratio: number };
  ik?: {
    effector: number;
    links: { bone: number; limitX?: [number, number] }[];
    iterations: number;
    maxAngle: number;
  };
}

/** A semi-standard MMD skeleton posed at a target's proportions. */
export interface MmdProxy {
  bones: MmdProxyBone[];
  index: Map<string, number>;
  // Metres per MMD unit of motion translation
  unit: number;
}

/** A point in the target's space (glTF: right-handed, +y up, metres) in the proxy's. */
export function toMmdSpace(out: vec3, p: ArrayLike<number>): vec3 {
  return vec3.set(out, p[0], p[1], -p[2]);
}

/**
 * Builds the proxy from the target's joints: `anchor` gives a bone's rest position in the
 * proxy's space where the target has a joint for it; the bones that exist only in MMD are placed
 * from those. Every bone needs `下半身`, `左足` and `右足` at least.
 */
export function buildMmdProxy(
  anchor: (name: string) => vec3 | undefined,
  options: { referenceLegHeight?: number; bones?: readonly MmdBoneDef[] } = {},
): MmdProxy {
  const defs = options.bones ?? MMD_SEMI_STANDARD;
  const index = new Map(defs.map((def, i) => [def.name, i]));
  const at = (name: string) => {
    const i = index.get(name);
    return i === undefined ? undefined : bones[i]?.rest;
  };
  const bones: MmdProxyBone[] = [];
  for (const def of defs) {
    const parent = def.parent === null ? -1 : index.get(def.parent)!;
    bones.push({
      name: def.name,
      parent,
      children: [],
      rest: restOf(def, anchor, at) ?? vec3.clone(parent >= 0 ? bones[parent].rest : [0, 0, 0]),
      afterIk: def.afterIk ?? false,
      append: def.append && { bone: index.get(def.append.bone)!, ratio: def.append.ratio },
      ik: def.ik && {
        effector: index.get(def.ik.effector)!,
        links: def.ik.links.map((link) => ({ bone: index.get(link.bone)!, limitX: link.limitX })),
        iterations: def.ik.iterations,
        maxAngle: def.ik.maxAngle,
      },
    });
    if (parent >= 0) bones[parent].children.push(bones.length - 1);
  }
  const legHeight = (at('左足')![1] + at('右足')![1]) / 2;
  const unit = legHeight / (options.referenceLegHeight ?? MMD_REFERENCE_LEG_HEIGHT);
  return { bones, index, unit };
}

// Where a bone sits when the target has no joint of its own for it
function restOf(
  def: MmdBoneDef,
  anchor: (name: string) => vec3 | undefined,
  at: (name: string) => vec3 | undefined,
): vec3 | undefined {
  const own = anchor(def.name);
  if (own) return vec3.clone(own);
  const name = def.name;
  const s = name[0];
  const copy = (other: string) => {
    const p = at(other);
    return p && vec3.clone(p);
  };
  // A child is placed after the bone, so a midpoint reads the target's joints first
  const mid = (a: string, b: string) => {
    const pa = anchor(a) ?? at(a);
    const pb = anchor(b) ?? at(b);
    return pa && pb ? vec3.lerp(vec3.create(), pa, pb, 0.5) : undefined;
  };
  switch (name) {
    case '全ての親':
      return vec3.create();
    case 'センター':
    case 'センター2':
    case 'グルーブ':
    case 'グルーブ2':
    case '腰': {
      const pivot = anchor('グルーブ2') ?? anchor('グルーブ') ?? anchor('下半身');
      return pivot && vec3.clone(pivot);
    }
    case '上半身1':
      return mid('上半身', '上半身2');
  }
  if (name.startsWith('腰キャンセル')) {
    const p = anchor(`${name.slice(-1)}足`);
    return p && vec3.clone(p);
  }
  if (name.endsWith('肩P')) return anchor(`${s}肩`) && vec3.clone(anchor(`${s}肩`)!);
  if (name.endsWith('肩C')) return anchor(`${s}腕`) && vec3.clone(anchor(`${s}腕`)!);
  if (name.endsWith('腕捩')) return mid(`${s}腕`, `${s}ひじ`) ?? copy(`${s}腕`);
  if (name.endsWith('手捩')) return mid(`${s}ひじ`, `${s}手首`) ?? copy(`${s}ひじ`);
  if (name.endsWith('足IK親')) {
    const ankle = at(`${s}足首`);
    return ankle && vec3.fromValues(ankle[0], 0, ankle[2]);
  }
  if (name.endsWith('つま先ＩＫ')) return copy(`${s}つま先`);
  if (name.endsWith('足ＩＫ')) return copy(`${s}足首`);
  if (name.endsWith('足先EX')) return copy(`${s}つま先`);
  if (name.endsWith('D')) return copy(name.slice(0, -1));
  return undefined;
}
