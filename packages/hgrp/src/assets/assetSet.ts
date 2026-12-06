// One published HGRP asset set: its manifest, opened once, and every read of a file in it. A
// reader names a file by its path under the hgrp root; the URL a deployment published it under
// is the set's business.
import type { VfxLibrarySource } from '@renderer/assets/vfx/library';
import { type HGRPAssetKind, type HGRPAssetManifest, hgrpAssetKind } from './manifest';

export interface HGRPAssetSet {
  readonly manifest: HGRPAssetManifest;
  readonly manifestUrl: string;
  /** The absolute URL of a path under the hgrp root; undefined when the set does not publish it. */
  url(path: string): string | undefined;
  /** Every published file's absolute URL, the manifest's own first. */
  urls(): string[];
  /** The files of a kind, path -> absolute URL, in manifest order; `folder` narrows to one folder. */
  filesOf(kind: HGRPAssetKind, folder?: string): Map<string, string>;
  /**
   * A cooked JSON file, fetched once per path. A file of another schema version throws, naming
   * the cook step that rewrites it (`rerun`); a failed read is not remembered, so a retry
   * fetches again.
   */
  json<T extends { schemaVersion: number }>(
    path: string,
    schema: number,
    rerun: string,
  ): Promise<T>;
  /** The effect library's files (`_vfx/`), for renderer's createVfxLibrary. */
  vfxSource(): VfxLibrarySource;
}

const VFX_ROOT = '_vfx/';

export async function openHGRPAssetSet(
  manifestUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<HGRPAssetSet> {
  const response = await fetchFn(manifestUrl);
  if (!response.ok) {
    throw new Error(`[hgrp] asset manifest ${manifestUrl}: HTTP ${response.status}`);
  }
  return hgrpAssetSet((await response.json()) as HGRPAssetManifest, manifestUrl, fetchFn);
}

export function hgrpAssetSet(
  manifest: HGRPAssetManifest,
  manifestUrl: string,
  fetchFn: typeof fetch = fetch,
): HGRPAssetSet {
  const urls = new Map<string, string>();
  const byKind = new Map<HGRPAssetKind, Map<string, string>>();
  for (const [path, file] of Object.entries(manifest.files)) {
    const url = new URL(file, manifestUrl).href;
    urls.set(path, url);
    const kind = hgrpAssetKind(path);
    if (!kind) continue;
    const files = byKind.get(kind) ?? new Map<string, string>();
    files.set(path, url);
    byKind.set(kind, files);
  }
  const reads = new Map<string, Promise<unknown>>();

  return {
    manifest,
    manifestUrl,
    url: (path) => urls.get(path),
    urls: () => [manifestUrl, ...urls.values()],
    filesOf(kind, folder) {
      const files = byKind.get(kind) ?? new Map<string, string>();
      if (folder === undefined) return new Map(files);
      const prefix = `${folder}/`;
      return new Map([...files].filter(([path]) => path.startsWith(prefix)));
    },
    vfxSource: () => ({
      url: (path) => urls.get(VFX_ROOT + path),
      paths: () =>
        [...urls.keys()].flatMap((path) =>
          path.startsWith(VFX_ROOT) ? [path.slice(VFX_ROOT.length)] : [],
        ),
    }),
    json<T extends { schemaVersion: number }>(path: string, schema: number, rerun: string) {
      let read = reads.get(path) as Promise<T> | undefined;
      if (!read) {
        const url = urls.get(path);
        read = (async () => {
          if (!url) throw new Error(`[hgrp] ${path} is not in the asset manifest`);
          const response = await fetchFn(url);
          if (!response.ok) throw new Error(`[hgrp] ${path}: HTTP ${response.status}`);
          const data = (await response.json()) as T;
          if (data.schemaVersion !== schema) {
            throw new Error(
              `[hgrp] ${path} schemaVersion ${data.schemaVersion}, expected ${schema} (re-run ${rerun})`,
            );
          }
          return data;
        })();
        read.catch(() => reads.delete(path));
        reads.set(path, read);
      }
      return read;
    },
  };
}
