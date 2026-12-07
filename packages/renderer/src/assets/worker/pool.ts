// The asset workers: a fixed set started on the first job, each job sent to the worker with the
// fewest in flight. Inputs are transferred in, results transferred back (comlink carries the
// calls).

import { transfer, wrap, type Remote } from 'comlink';
import AssetWorker from './asset.worker.ts?worker';
import type { AssetWorkerApi } from './asset.worker';
import type { AssetJobKind, AssetJobs } from './protocol';
import { transferablesOf } from './transfer';

export class AssetWorkerPool {
  private readonly workers: Remote<AssetWorkerApi>[];
  private readonly inFlight: number[];
  private basis: Promise<void> | undefined;

  constructor(size: number) {
    this.workers = Array.from({ length: size }, () => wrap<AssetWorkerApi>(new AssetWorker()));
    this.inFlight = this.workers.map(() => 0);
  }

  async run<K extends AssetJobKind>(
    kind: K,
    input: AssetJobs[K]['input'],
  ): Promise<AssetJobs[K]['output']> {
    if (kind === 'ktx2') await this.ensureBasis();
    const worker = this.inFlight.indexOf(Math.min(...this.inFlight));
    this.inFlight[worker]++;
    try {
      return (await this.workers[worker].run(
        kind,
        transfer(input, transferablesOf(input)),
      )) as AssetJobs[K]['output'];
    } finally {
      this.inFlight[worker]--;
    }
  }

  // Every worker gets the transcoder, the first time any of them needs it
  private ensureBasis(): Promise<void> {
    this.basis ??= (async () => {
      const { basisScript, basisWasmUrl } = await import('../ktx2/basisAssets');
      const wasm = await fetch(basisWasmUrl).then((response) => response.arrayBuffer());
      await Promise.all(
        this.workers.map((worker) => {
          const copy = wasm.slice(0);
          return worker.initBasis(basisScript, transfer(copy, [copy]));
        }),
      );
    })();
    return this.basis;
  }
}
