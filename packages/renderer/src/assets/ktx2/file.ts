// The KTX2 container as the HGRP cook publishes it (scripts/hgrp/texture-compress.mjs), told
// from a PNG by its file identifier.

// KTX 2.0 §3.1 file identifier: «KTX 20»\r\n\x1A\n
const IDENTIFIER = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];

export function isKTX2(bytes: Uint8Array): boolean {
  return bytes.length >= IDENTIFIER.length && IDENTIFIER.every((byte, i) => bytes[i] === byte);
}
