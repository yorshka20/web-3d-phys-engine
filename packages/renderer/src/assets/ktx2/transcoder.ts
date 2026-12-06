// KTX2 (UASTC) -> GPU blocks, off the main thread: a small pool of transcode workers, started
// on the first file. Each worker instantiates its own copy of the transcoder from the script
// (inlined as text: a module that imports this one is itself loaded on demand) and the wasm
// fetched once here.

import transcoderScript from './basis/basis_transcoder.js?raw';
import transcoderWasmUrl from './basis/basis_transcoder.wasm?url';
import TranscodeWorker from './transcode.worker.ts?worker';
import type { TranscodeRequest, TranscodeResponse } from './transcode.worker';
import type { CompressedTexture, CompressedTextureTarget } from './types';

interface Pending {
  resolve: (texture: CompressedTexture) => void;
  reject: (error: Error) => void;
}

class TranscoderPool {
  private readonly workers: Worker[];
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private next = 0;

  constructor(size: number, script: string, wasm: ArrayBuffer) {
    this.workers = Array.from({ length: size }, () => {
      const worker = new TranscodeWorker();
      worker.onmessage = (event: MessageEvent<TranscodeResponse>) => this.settle(event.data);
      const init: TranscodeRequest = { type: 'init', script, wasm: wasm.slice(0) };
      worker.postMessage(init);
      return worker;
    });
  }

  transcode(bytes: ArrayBuffer, target: CompressedTextureTarget): Promise<CompressedTexture> {
    const id = this.nextId++;
    const worker = this.workers[this.next];
    this.next = (this.next + 1) % this.workers.length;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const request: TranscodeRequest = { type: 'transcode', id, bytes, target };
      worker.postMessage(request, [bytes]);
    });
  }

  private settle(response: TranscodeResponse): void {
    const pending = this.pending.get(response.id);
    if (!pending) return;
    this.pending.delete(response.id);
    if ('error' in response) pending.reject(new Error(response.error));
    else pending.resolve(response.texture);
  }
}

let pool: Promise<TranscoderPool> | undefined;

function transcoderPool(): Promise<TranscoderPool> {
  pool ??= (async () => {
    const wasm = await fetch(transcoderWasmUrl).then((response) => response.arrayBuffer());
    const size = Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency ?? 4) / 2)));
    return new TranscoderPool(size, transcoderScript, wasm);
  })();
  return pool;
}

/** Transcode a KTX2 file's UASTC blocks to `target`; `bytes` is transferred to the worker. */
export async function transcodeKTX2(
  bytes: ArrayBuffer,
  target: CompressedTextureTarget,
): Promise<CompressedTexture> {
  return (await transcoderPool()).transcode(bytes, target);
}
