/**
 * The semi-standard MMD skeleton a motion is evaluated on: the bones motions key by name, their
 * hierarchy, the bones that copy a share of another's rotation, and the leg IK. It is the
 * skeleton common motion data is authored against; a model-specific bone a motion keys beyond
 * it is not evaluated.
 */

export interface MmdIkLinkDef {
  bone: string;
  // Rotation about the bone's x axis is all the link may take, within [min, max] radians
  limitX?: [number, number];
}

export interface MmdIkDef {
  // The bone the chain moves onto the IK bone's position
  effector: string;
  // From the effector's parent outwards
  links: MmdIkLinkDef[];
  iterations: number;
  // The most a link turns in one iteration, radians
  maxAngle: number;
}

export interface MmdBoneDef {
  name: string;
  parent: string | null;
  // Evaluated after the IK: the bones that read the IK's result
  afterIk?: boolean;
  // Takes `ratio` of another bone's local rotation (negative: the inverse share)
  append?: { bone: string; ratio: number };
  ik?: MmdIkDef;
}

// Knees bend one way only, never quite straight
const KNEE_LIMIT: [number, number] = [-Math.PI, -0.5 * (Math.PI / 180)];

const FINGERS = [
  ['親指０', '親指１', '親指２'],
  ['人指１', '人指２', '人指３'],
  ['中指１', '中指２', '中指３'],
  ['薬指１', '薬指２', '薬指３'],
  ['小指１', '小指２', '小指３'],
] as const;

function side(s: '左' | '右'): MmdBoneDef[] {
  const cancel = `腰キャンセル${s}`;
  const bones: MmdBoneDef[] = [
    { name: cancel, parent: '下半身', append: { bone: '腰', ratio: -1 } },
    { name: `${s}足`, parent: cancel },
    { name: `${s}ひざ`, parent: `${s}足` },
    { name: `${s}足首`, parent: `${s}ひざ` },
    { name: `${s}つま先`, parent: `${s}足首` },
    { name: `${s}肩P`, parent: '上半身2' },
    { name: `${s}肩`, parent: `${s}肩P` },
    { name: `${s}肩C`, parent: `${s}肩`, append: { bone: `${s}肩P`, ratio: -1 } },
    { name: `${s}腕`, parent: `${s}肩C` },
    { name: `${s}腕捩`, parent: `${s}腕` },
    { name: `${s}ひじ`, parent: `${s}腕捩` },
    { name: `${s}手捩`, parent: `${s}ひじ` },
    { name: `${s}手首`, parent: `${s}手捩` },
  ];
  for (const finger of FINGERS) {
    finger.forEach((joint, i) => {
      bones.push({ name: `${s}${joint}`, parent: i === 0 ? `${s}手首` : `${s}${finger[i - 1]}` });
    });
  }
  bones.push(
    { name: `${s}足IK親`, parent: '全ての親' },
    {
      name: `${s}足ＩＫ`,
      parent: `${s}足IK親`,
      afterIk: true,
      ik: {
        effector: `${s}足首`,
        links: [{ bone: `${s}ひざ`, limitX: KNEE_LIMIT }, { bone: `${s}足` }],
        iterations: 40,
        maxAngle: 2,
      },
    },
    {
      name: `${s}つま先ＩＫ`,
      parent: `${s}足ＩＫ`,
      afterIk: true,
      ik: {
        effector: `${s}つま先`,
        links: [{ bone: `${s}足首` }],
        iterations: 40,
        maxAngle: 4 * (Math.PI / 180),
      },
    },
    { name: `${s}足D`, parent: cancel, afterIk: true, append: { bone: `${s}足`, ratio: 1 } },
    { name: `${s}ひざD`, parent: `${s}足D`, afterIk: true, append: { bone: `${s}ひざ`, ratio: 1 } },
    {
      name: `${s}足首D`,
      parent: `${s}ひざD`,
      afterIk: true,
      append: { bone: `${s}足首`, ratio: 1 },
    },
    { name: `${s}足先EX`, parent: `${s}足首D`, afterIk: true },
  );
  return bones;
}

/** Parents before children; bones after the IK follow the IK bones that precede them. */
export const MMD_SEMI_STANDARD: readonly MmdBoneDef[] = [
  { name: '全ての親', parent: null },
  { name: 'センター', parent: '全ての親' },
  // センター2 / グルーブ2 / 上半身1: common extensions motions key in series with the trunk
  { name: 'センター2', parent: 'センター' },
  { name: 'グルーブ', parent: 'センター2' },
  { name: 'グルーブ2', parent: 'グルーブ' },
  { name: '腰', parent: 'グルーブ2' },
  { name: '上半身', parent: '腰' },
  { name: '上半身1', parent: '上半身' },
  { name: '上半身2', parent: '上半身1' },
  { name: '首', parent: '上半身2' },
  { name: '頭', parent: '首' },
  { name: '下半身', parent: '腰' },
  ...side('左'),
  ...side('右'),
];

/** The bones of an arm, from the upper arm outwards: what an arm's rest correction turns. */
export function mmdArmBones(s: '左' | '右'): string[] {
  return [
    `${s}腕`,
    `${s}腕捩`,
    `${s}ひじ`,
    `${s}手捩`,
    `${s}手首`,
    ...FINGERS.flatMap((finger) => finger.map((joint) => `${s}${joint}`)),
  ];
}
