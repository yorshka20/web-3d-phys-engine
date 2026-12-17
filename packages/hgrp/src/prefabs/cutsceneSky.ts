import { readJson } from '@renderer/assets/download';
import type { EquirectImage } from '@renderer/assets/hdr';
import type { HGRPAssetSet } from '../assets/assetSet';
import { hgrpCutsceneFile, type HGRPCutsceneSky } from '../formats/cutscene';
import { equirectOf } from './skyImage';

export interface HGRPLoadedSky extends HGRPCutsceneSky {
  readonly image: EquirectImage;
}

/** The sun and sky the cutscene `id` brings; undefined for one the set has none for. */
export async function loadHGRPCutsceneSky(
  assets: HGRPAssetSet,
  id: string,
): Promise<HGRPLoadedSky | undefined> {
  const file = assets.file(hgrpCutsceneFile(id, 'sky.json'));
  if (!file) return undefined;
  const sky = await readJson<HGRPCutsceneSky>(file);
  const map = assets.file(hgrpCutsceneFile(id, sky.cubemap.file));
  if (!map) throw new Error(`[hgrp] cutscene ${id}: no ${sky.cubemap.file} in the asset set`);
  return { ...sky, image: equirectOf(await map.read(), sky.cubemap.size) };
}
