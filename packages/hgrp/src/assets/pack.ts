// A deployment publishes the asset set as packs: flat files of sealed members, each the bytes of
// one file of the set. A member is
//
//   codec (1 byte) · iv (16 bytes) · AES-256-CTR ciphertext of the codec's encoding of the file
//
// with the counter running over the whole 16-byte block. The manifest is itself one sealed
// member, served alone. Unsealing gives back the file's bytes exactly as the cook wrote them.

export const HGRP_SEALED_HEADER_BYTES = 17;

export const HGRP_PACK_CODECS = {
  stored: 0,
  deflateRaw: 1,
} as const;

/** The deployment's key (base64 of 32 bytes), as the app is built with it. */
export function importHGRPPackKey(base64: string): Promise<CryptoKey> {
  const raw = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  if (raw.byteLength !== 32) {
    throw new Error(`[hgrp] the pack key is ${raw.byteLength} bytes, expected 32`);
  }
  return crypto.subtle.importKey('raw', raw, 'AES-CTR', false, ['decrypt']);
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A sealed member's file bytes. */
export async function unsealHGRPMember(sealed: Uint8Array, key: CryptoKey): Promise<Uint8Array> {
  if (sealed.byteLength < HGRP_SEALED_HEADER_BYTES) {
    throw new Error(`[hgrp] a sealed member of ${sealed.byteLength} bytes has no header`);
  }
  const codec = sealed[0];
  const counter = sealed.slice(1, HGRP_SEALED_HEADER_BYTES);
  const encoded = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-CTR', counter, length: 128 },
      key,
      sealed.subarray(HGRP_SEALED_HEADER_BYTES),
    ),
  );
  switch (codec) {
    case HGRP_PACK_CODECS.stored:
      return encoded;
    case HGRP_PACK_CODECS.deflateRaw:
      return inflateRaw(encoded);
    default:
      throw new Error(`[hgrp] unknown pack codec ${codec}`);
  }
}
