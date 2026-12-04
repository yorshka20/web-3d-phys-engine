/** A pipeline by its cache key, with the descriptor it is built from when the key misses. */
export interface RenderPipelineRequest {
  key: string;
  describe(): GPURenderPipelineDescriptor;
}

/**
 * A pass's or stage's pipelines by cache key, reachable two ways. The frame path (`get`) needs
 * the pipeline now and builds a missing one with createRenderPipeline, whose compile the first
 * draw then waits for — a frame that stalls. A preload (`compile`) builds it with
 * createRenderPipelineAsync, so the compile runs while frames keep presenting, and the frame
 * that first draws with it finds it ready.
 */
export class RenderPipelineCache {
  private readonly ready = new Map<string, GPURenderPipeline>();
  private readonly compiling = new Map<string, Promise<GPURenderPipeline>>();

  constructor(private readonly device: () => GPUDevice) {}

  get({ key, describe }: RenderPipelineRequest): GPURenderPipeline {
    let pipeline = this.ready.get(key);
    if (!pipeline) {
      pipeline = this.device().createRenderPipeline(describe());
      this.ready.set(key, pipeline);
    }
    return pipeline;
  }

  compile({ key, describe }: RenderPipelineRequest): Promise<GPURenderPipeline> {
    const pipeline = this.ready.get(key);
    if (pipeline) return Promise.resolve(pipeline);
    let compiling = this.compiling.get(key);
    if (!compiling) {
      compiling = this.device()
        .createRenderPipelineAsync(describe())
        .then((compiled) => {
          // A frame that needed the key before the compile landed built its own; keep that one
          const kept = this.ready.get(key) ?? compiled;
          this.ready.set(key, kept);
          return kept;
        })
        .finally(() => this.compiling.delete(key));
      this.compiling.set(key, compiling);
    }
    return compiling;
  }
}
