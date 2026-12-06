// One published HGRP asset set: its manifest, opened once, and every read of a file in it. A
// reader names a file by its path under the hgrp root and gets its bytes; where and in what
// container a deployment published it is the set's business.
import { type ByteSource, readJson, urlByteSource } from '@renderer/assets/download';
import type { VfxLibrarySource } from '@renderer/assets/vfx/library';
import { type HGRPAssetKind, type HGRPAssetManifest, hgrpAssetKind } from './manifest';

export interface HGRPAssetSet {
  readonly manifest: HGRPAssetManifest;
  /** A file of the set by its path under the hgrp root; undefined when the set does not publish it. */
  file(path: string): ByteSource | undefined;
  /** Every URL the set is served from, the manifest's own first. */
  urls(): string[];
  /** The files of a kind, path -> source, in manifest order; `folder` narrows to one folder. */
  filesOf(kind: HGRPAssetKind, folder?: string): Map<string, ByteSource>;
  /**
   * A cooked JSON file, read once per path. A file of another schema version throws, naming
   * the cook step that rewrites it (`rerun`); a failed read is not remembered, so a retry
   * reads again.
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
  const files = new Map<string, ByteSource>();
  const byKind = new Map<HGRPAssetKind, Map<string, ByteSource>>();
  for (const [path, file] of Object.entries(manifest.files)) {
    const source = urlByteSource(new URL(file, manifestUrl).href, fetchFn);
    files.set(path, source);
    const kind = hgrpAssetKind(path);
    if (!kind) continue;
    const ofKind = byKind.get(kind) ?? new Map<string, ByteSource>();
    ofKind.set(path, source);
    byKind.set(kind, ofKind);
  }
  const reads = new Map<string, Promise<unknown>>();

  return {
    manifest,
    file: (path) => files.get(path),
    urls: () => [manifestUrl, ...[...files.values()].map((source) => source.id)],
    filesOf(kind, folder) {
      const ofKind = byKind.get(kind) ?? new Map<string, ByteSource>();
      if (folder === undefined) return new Map(ofKind);
      const prefix = `${folder}/`;
      return new Map([...ofKind].filter(([path]) => path.startsWith(prefix)));
    },
    vfxSource: () => ({
      file: (path) => files.get(VFX_ROOT + path),
      paths: () =>
        [...files.keys()].flatMap((path) =>
          path.startsWith(VFX_ROOT) ? [path.slice(VFX_ROOT.length)] : [],
        ),
    }),
    json<T extends { schemaVersion: number }>(path: string, schema: number, rerun: string) {
      let read = reads.get(path) as Promise<T> | undefined;
      if (!read) {
        const source = files.get(path);
        read = (async () => {
          if (!source) throw new Error(`[hgrp] ${path} is not in the asset manifest`);
          const data = await readJson<T>(source);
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
