import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { openHGRPAssetSet } from '../assetSet';
import type { HGRPAssetManifest } from '../manifest';
import { HGRP_PACK_CODECS } from '../pack';

// The writer's side of pack.ts, as a deployment seals a member (node:crypto's AES-CTR runs its
// counter over the whole block, as the reader asks WebCrypto to)
function seal(bytes: Uint8Array, key: Buffer, deflate: boolean): Buffer {
  const encoded = deflate ? deflateRawSync(bytes) : Buffer.from(bytes);
  const iv = createHash('sha256').update(encoded).digest().subarray(0, 16);
  // A counter near the top of its low 64 bits: the reader must carry into the high half
  iv.fill(0xff, 8, 16);
  const cipher = createCipheriv('aes-256-ctr', key, iv);
  const codec = deflate ? HGRP_PACK_CODECS.deflateRaw : HGRP_PACK_CODECS.stored;
  return Buffer.concat([Buffer.from([codec]), iv, cipher.update(encoded), cipher.final()]);
}

const BASE = 'https://cdn.example/hgrp/';

function deployment() {
  const key = randomBytes(32);
  const glb = randomBytes(5000);
  const preset = new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, materials: {} }));
  const members = [seal(glb, key, false), seal(preset, key, true)];
  const pack = Buffer.concat(members);
  const manifest: HGRPAssetManifest = {
    files: {
      'pelica/pelica.glb': [0, 0, members[0].byteLength, 'c0'],
      'pelica/preset.json': [0, members[0].byteLength, members[1].byteLength, 'c1'],
    },
    packs: ['p/0a1b.bin'],
    clipIndexes: {},
  };
  const bodies = new Map<string, Uint8Array>([
    [`${BASE}index.bin`, seal(new TextEncoder().encode(JSON.stringify(manifest)), key, true)],
    [`${BASE}p/0a1b.bin`, pack],
  ]);
  const fetchFn = vi.fn(async (url: string) => {
    const body = bodies.get(url);
    return body ? new Response(body) : new Response(null, { status: 404 });
  });
  return { key: key.toString('base64'), glb, fetchFn: fetchFn as unknown as typeof fetch };
}

describe('a packed asset set', () => {
  it('unseals the manifest and reads members back byte for byte', async () => {
    const { key, glb, fetchFn } = deployment();
    const set = await openHGRPAssetSet(`${BASE}index.bin`, { fetchFn, key });
    const model = set.file('pelica/pelica.glb')!;
    expect(model.id).toBe('c0');
    expect(await model.read()).toEqual(new Uint8Array(glb));
    expect(await set.json('pelica/preset.json', 1, 'convert')).toEqual({
      schemaVersion: 1,
      materials: {},
    });
    expect(set.urls()).toEqual([`${BASE}index.bin`, `${BASE}p/0a1b.bin`]);
  });

  it('downloads a pack once for its members, and counts it once', async () => {
    const { key, fetchFn } = deployment();
    const set = await openHGRPAssetSet(`${BASE}index.bin`, { fetchFn, key });
    const totals: (number | undefined)[] = [];
    await Promise.all(
      ['pelica/pelica.glb', 'pelica/preset.json'].map((path) =>
        set.file(path)!.read((_, total) => totals.push(total)),
      ),
    );
    await set.file('pelica/pelica.glb')!.read();
    expect(vi.mocked(fetchFn).mock.calls.map(([url]) => url)).toEqual([
      `${BASE}index.bin`,
      `${BASE}p/0a1b.bin`,
    ]);
    expect(totals.at(-1)).toBe(0);
  });

  it('refuses a packed manifest without a key', async () => {
    const { fetchFn } = deployment();
    await expect(openHGRPAssetSet(`${BASE}index.bin`, { fetchFn })).rejects.toThrow();
  });
});
