import { releaseProxy, type Remote, wrap } from 'comlink';
import type { LocalPropBackend, PropBackend } from './backend';
import type { PropInput, PropOutput } from './protocol';
import PropWorker from './prop.worker.ts?worker';

/** The prop simulation in a worker of its own. */
export class WorkerPropBackend implements PropBackend {
  private readonly worker = new PropWorker();
  private readonly remote: Remote<LocalPropBackend> = wrap<LocalPropBackend>(this.worker);

  init(): Promise<void> {
    return this.remote.init();
  }

  run(input: PropInput): Promise<PropOutput> {
    return this.remote.run(input);
  }

  dispose(): void {
    this.remote[releaseProxy]();
    this.worker.terminate();
  }
}
