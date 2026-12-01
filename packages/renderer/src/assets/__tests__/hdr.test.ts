import { describe, expect, it } from 'vitest';
import { decodeRadianceHDR } from '../hdr';

const header = (width: number, height: number) =>
  new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`);

function file(...parts: Uint8Array[]): ArrayBuffer {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out.buffer;
}

describe('decodeRadianceHDR', () => {
  it('decodes flat RGBE pixels: mantissa / 256 x 2^(e - 128)', () => {
    // (128, 64, 0, e=129) = (0.5, 0.25, 0) x 2 = (1, 0.5, 0); e = 0 is black
    const image = decodeRadianceHDR(
      file(header(2, 1), new Uint8Array([128, 64, 0, 129, 200, 200, 200, 0])),
    );
    expect(image.width).toBe(2);
    expect(Array.from(image.data)).toEqual([1, 0.5, 0, 1, 0, 0, 0, 1]);
  });

  it('decodes run-length scanlines channel by channel', () => {
    const width = 8;
    // R: a run of 8 x 128; G: 8 literals; B: a run of 8 x 0; E: a run of 8 x 129
    const scanline = new Uint8Array([
      2,
      2,
      0,
      width,
      128 + 8,
      128,
      8,
      0,
      32,
      64,
      96,
      128,
      160,
      192,
      224,
      128 + 8,
      0,
      128 + 8,
      129,
    ]);
    const image = decodeRadianceHDR(file(header(width, 1), scanline));
    for (let x = 0; x < width; x++) {
      expect(image.data[x * 4]).toBe(1);
      expect(image.data[x * 4 + 1]).toBe((x * 32) / 128);
      expect(image.data[x * 4 + 2]).toBe(0);
    }
  });
});
