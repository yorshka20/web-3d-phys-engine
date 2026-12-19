import { restPoseReference } from '@animation/clip/additive';
import type { AnimationClip } from '@animation/clip/types';
import type { AnimGraphDef } from '@animation/graph/graph';
import { singleClipGraph } from '@animation/graph/singleClip';
import type { ByteSource } from '@renderer/assets/download';
import type { GLTFModel } from '@renderer/assets/GltfModel';
import { AssetLoader } from '@renderer/webGPU/core/AssetLoader';

/** A row of a character's clips/index.json, as far as playing it goes (kb cooked-contract §6). */
export interface WuwaClipFile {
  name: string;
  // Beside the index
  file: string;
  // The ribbon clips played on top of it: additives on the reference pose that key the
  // secondary bones (hair, skirt, ribbons) the body clip leaves at rest
  ribbons?: readonly string[];
  // Where the clip holds the skeleton's root bone (UE bForceRootLock / root motion, with its
  // RootMotionRootLock); absent: the root plays as keyed
  rootLock?: string;
}

/**
 * Attaches `clip` and its ribbon clips to the character's model, `index` the path of its
 * clips/index.json in the asset set, `rows` that index's rows and `file` the set's files by path.
 */
export async function loadWuwaClip(options: {
  assetId: string;
  rows: readonly WuwaClipFile[];
  clip: string;
  index: string;
  file: (path: string) => ByteSource | undefined;
}): Promise<void> {
  const { assetId, rows, clip, index, file: setFile } = options;
  const played = [rowOf(rows, clip), ...ribbonsOf(rows, clip)];
  // A row's file is beside the index
  const folder = index.slice(0, index.lastIndexOf('/') + 1);
  await AssetLoader.loadGLTFClips(
    assetId,
    played.map(({ name, file }) => {
      const source = setFile(folder + file);
      if (!source) throw new Error(`[wuwa] clip ${folder + file} is not in the asset manifest`);
      return { name, source, own: true };
    }),
  );
  const model = AssetLoader.getAssetData<'gltf'>(assetId);
  if (!model?.nodes) throw new Error(`[wuwa] ${assetId}: the model carries no node hierarchy`);
  played.forEach((row, i) => {
    const loaded = model.animations?.find((candidate) => candidate.name === row.name);
    if (!loaded) throw new Error(`[wuwa] ${assetId}: clip "${row.name}" did not attach`);
    if (row.rootLock !== undefined) lockRoot(model, loaded, row.rootLock);
    // A ribbon clip is the export's bake of an additive onto the reference pose
    if (i > 0) loaded.additiveReference ??= restPoseReference(model.nodes!, loaded);
  });
}

/** What playing `clip` plays: the clip, its ribbon clips added over it on the same clock. */
export function wuwaClipGraph(
  rows: readonly WuwaClipFile[],
  clip: string,
  loop: boolean,
): AnimGraphDef {
  return {
    ...singleClipGraph(clip, { loop }),
    layers: ribbonsOf(rows, clip).map(({ name }) => ({
      name,
      blending: 'additive' as const,
      root: { kind: 'clip' as const, clip: name, loop },
    })),
  };
}

function rowOf(rows: readonly WuwaClipFile[], clip: string): WuwaClipFile {
  const row = rows.find((candidate) => candidate.name === clip);
  if (!row) throw new Error(`[wuwa] no clip "${clip}" in the index`);
  return row;
}

function ribbonsOf(rows: readonly WuwaClipFile[], clip: string): WuwaClipFile[] {
  return (rowOf(rows, clip).ribbons ?? []).map((name) => rowOf(rows, name));
}

// UE samples a root-locked sequence with its root bone (bone 0, the skin's first joint) at the
// lock pose; at the reference pose, a clip without the root's channels
function lockRoot(model: GLTFModel, clip: AnimationClip, lock: string): void {
  if (lock !== 'RefPose') {
    throw new Error(`[wuwa] clip "${clip.name}": root lock ${lock} is not played`);
  }
  const root = model.skins?.[0]?.joints[0];
  if (root === undefined) throw new Error(`[wuwa] clip "${clip.name}": the model has no skin`);
  clip.channels = clip.channels.filter((channel) => channel.node !== root);
}
