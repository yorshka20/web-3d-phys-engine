import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { instantiateBasis, transcodeKTX2File, type BasisModule } from '../basis';
import { isKTX2 } from '../file';

// The fixture is the cook's output for a 16x16 gradient PNG (r = 16x, g = 16y, b = 128, opaque),
// encoded linear: `{"op":"texture","src":<png>,"out":<ktx2>,"srgb":false}` to tools/hgrp-cook.
const read = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)));
const bytes = () => new Uint8Array(read('./fixtures/gradient.ktx2')).buffer as ArrayBuffer;

let basis: BasisModule;

beforeAll(async () => {
  // Under Node the Emscripten build takes its Node path, which reads the CommonJS globals
  Object.assign(globalThis, {
    require: createRequire(import.meta.url),
    __dirname: fileURLToPath(new URL('.', import.meta.url)),
  });
  const wasm = read('../basis/basis_transcoder.wasm');
  basis = await instantiateBasis(
    read('../basis/basis_transcoder.js').toString('utf8'),
    wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer,
  );
});

describe('KTX2 transcoding', () => {
  it('recognizes the container', () => {
    expect(isKTX2(new Uint8Array(bytes()))).toBe(true);
    expect(isKTX2(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
  });

  it.each(['bc7', 'astc'] as const)('gives every mip level as whole %s blocks', (target) => {
    const texture = transcodeKTX2File(basis, bytes(), target);
    expect(texture).toMatchObject({ kind: 'compressed', target, width: 16, height: 16 });
    // 16, 8, 4, 2, 1: a level below a block is still one block of 16 bytes
    expect(texture.levels.map((level) => level.byteLength)).toEqual([256, 64, 16, 16, 16]);
  });

  it('keeps the content within block-compression error', () => {
    const file = new basis.KTX2File(new Uint8Array(bytes()));
    expect(file.startTranscoding()).toBeTruthy();
    const rgba = basis.transcoder_texture_format.cTFRGBA32.value;
    const pixels = new Uint8Array(file.getImageTranscodedSizeInBytes(0, 0, 0, rgba));
    expect(file.transcodeImage(pixels, 0, 0, 0, rgba, 0, -1, -1)).toBeTruthy();
    file.close();
    file.delete();
    let worst = 0;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const expected = [x * 16, y * 16, 128, 255];
        for (let c = 0; c < 4; c++) {
          worst = Math.max(worst, Math.abs(pixels[(y * 16 + x) * 4 + c] - expected[c]));
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(4);
  });
});
