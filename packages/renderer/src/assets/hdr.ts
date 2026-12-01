/**
 * Radiance RGBE (`.hdr`) decoding: the format HDRI environments ship in. Text header lines up
 * to an empty line, a resolution line (`-Y <height> +X <width>`, rows top to bottom), then one
 * RGBE pixel per four bytes — each scanline either flat or in the "new" run-length encoding,
 * where the four channels are stored as separate run-length streams.
 */

export interface EquirectImage {
  width: number;
  height: number;
  // Linear RGBA, rows top (zenith) to bottom (nadir), alpha 1
  data: Float32Array;
}

export function decodeRadianceHDR(buffer: ArrayBuffer): EquirectImage {
  const bytes = new Uint8Array(buffer);
  let pos = 0;
  const readLine = (): string => {
    const start = pos;
    while (pos < bytes.length && bytes[pos] !== 0x0a) pos++;
    const line = new TextDecoder().decode(bytes.subarray(start, pos));
    pos++;
    return line;
  };

  const magic = readLine();
  if (!magic.startsWith('#?')) {
    throw new Error('decodeRadianceHDR: not a Radiance file');
  }
  for (let line = readLine(); line.length > 0; line = readLine()) {
    if (line.startsWith('FORMAT=') && line !== 'FORMAT=32-bit_rle_rgbe') {
      throw new Error(`decodeRadianceHDR: unsupported ${line}`);
    }
  }
  const resolution = /^-Y (\d+) \+X (\d+)$/.exec(readLine().trim());
  if (!resolution) {
    throw new Error('decodeRadianceHDR: only -Y H +X W orientation is supported');
  }
  const height = Number(resolution[1]);
  const width = Number(resolution[2]);

  const data = new Float32Array(width * height * 4);
  const scanline = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    const runLength =
      width >= 8 &&
      width < 0x8000 &&
      bytes[pos] === 2 &&
      bytes[pos + 1] === 2 &&
      ((bytes[pos + 2] << 8) | bytes[pos + 3]) === width;
    if (runLength) {
      pos += 4;
      for (let channel = 0; channel < 4; channel++) {
        let x = 0;
        while (x < width) {
          let count = bytes[pos++];
          if (count > 128) {
            count -= 128;
            const value = bytes[pos++];
            for (let i = 0; i < count; i++) scanline[x++ * 4 + channel] = value;
          } else {
            for (let i = 0; i < count; i++) scanline[x++ * 4 + channel] = bytes[pos++];
          }
        }
      }
    } else {
      scanline.set(bytes.subarray(pos, pos + width * 4));
      pos += width * 4;
    }
    for (let x = 0; x < width; x++) {
      const e = scanline[x * 4 + 3];
      const o = (y * width + x) * 4;
      // RGBE: mantissas over 256 times 2^(e - 128); e = 0 is black
      const scale = e === 0 ? 0 : Math.pow(2, e - 136);
      data[o] = scanline[x * 4] * scale;
      data[o + 1] = scanline[x * 4 + 1] * scale;
      data[o + 2] = scanline[x * 4 + 2] * scale;
      data[o + 3] = 1;
    }
  }
  return { width, height, data };
}
