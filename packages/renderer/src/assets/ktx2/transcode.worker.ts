// One transcoder thread (basis.ts). The transcoder's script and wasm arrive in the first
// message (transcoder.ts), so the build bundles neither into the worker and both are fetched
// only when compressed textures are in use.

import { instantiateBasis, transcodeKTX2File, type BasisModule } from './basis';
import type { CompressedTexture, CompressedTextureTarget } from './types';

export type TranscodeRequest =
  | { type: 'init'; script: string; wasm: ArrayBuffer }
  | { type: 'transcode'; id: number; bytes: ArrayBuffer; target: CompressedTextureTarget };

export type TranscodeResponse =
  | { id: number; texture: CompressedTexture }
  | { id: number; error: string };

let basis: Promise<BasisModule> | undefined;

self.onmessage = async (event: MessageEvent<TranscodeRequest>) => {
  const request = event.data;
  if (request.type === 'init') {
    basis = instantiateBasis(request.script, request.wasm);
    return;
  }
  let response: TranscodeResponse;
  let transfer: Transferable[] = [];
  try {
    if (!basis) throw new Error('transcoder not initialized');
    const texture = transcodeKTX2File(await basis, request.bytes, request.target);
    response = { id: request.id, texture };
    transfer = texture.levels.map((level) => level.buffer as ArrayBuffer);
  } catch (error) {
    response = { id: request.id, error: error instanceof Error ? error.message : String(error) };
  }
  (self as unknown as Worker).postMessage(response, transfer);
};
