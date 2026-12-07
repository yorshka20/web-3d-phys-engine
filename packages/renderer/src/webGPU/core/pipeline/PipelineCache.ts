/** A pipeline by its cache key, with the descriptor it is built from when the key misses. */
export interface PipelineRequest<Descriptor> {
  key: string;
  describe(): Descriptor;
}

export type RenderPipelineRequest = PipelineRequest<GPURenderPipelineDescriptor>;
export type ComputePipelineRequest = PipelineRequest<GPUComputePipelineDescriptor>;

/**
 * A pass's or stage's pipelines by cache key, reachable two ways. The frame path (`get`) needs
 * the pipeline now and builds a missing one synchronously, whose compile the first use then
 * waits for — a frame that stalls. A preload (`compile`) builds it asynchronously, so the
 * compile runs while frames keep presenting, and the frame that first uses it finds it ready.
 */
class PipelineCache<Descriptor, Pipeline> {
  private readonly ready = new Map<string, Pipeline>();
  private readonly compiling = new Map<string, Promise<Pipeline>>();

  constructor(
    private readonly create: (descriptor: Descriptor) => Pipeline,
    private readonly createAsync: (descriptor: Descriptor) => Promise<Pipeline>,
  ) {}

  get({ key, describe }: PipelineRequest<Descriptor>): Pipeline {
    let pipeline = this.ready.get(key);
    if (!pipeline) {
      pipeline = this.create(describe());
      this.ready.set(key, pipeline);
    }
    return pipeline;
  }

  compile({ key, describe }: PipelineRequest<Descriptor>): Promise<Pipeline> {
    const pipeline = this.ready.get(key);
    if (pipeline) return Promise.resolve(pipeline);
    let compiling = this.compiling.get(key);
    if (!compiling) {
      compiling = this.createAsync(describe())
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

export class RenderPipelineCache extends PipelineCache<
  GPURenderPipelineDescriptor,
  GPURenderPipeline
> {
  constructor(device: () => GPUDevice) {
    super(
      (descriptor) => device().createRenderPipeline(descriptor),
      (descriptor) => device().createRenderPipelineAsync(descriptor),
    );
  }
}

export class ComputePipelineCache extends PipelineCache<
  GPUComputePipelineDescriptor,
  GPUComputePipeline
> {
  constructor(device: () => GPUDevice) {
    super(
      (descriptor) => device().createComputePipeline(descriptor),
      (descriptor) => device().createComputePipelineAsync(descriptor),
    );
  }
}
