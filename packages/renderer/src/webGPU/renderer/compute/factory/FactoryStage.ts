import type { FactoryGraphTables, FactoryJob } from '../../../../frame/factory';
import { MESH_INSTANCE_FLOATS } from '../../../../frame/types';
import { BindGroupManager } from '../../../core/BindGroupManager';
import { BufferManager } from '../../../core/BufferManager';
import { Inject, ServiceTokens } from '../../../core/decorators';
import { instanceKey } from '../../../core/drawOwnership';
import { ComputePipelineCache, ComputePipelineRequest } from '../../../core/pipeline/PipelineCache';
import { type OwnedKey, scoped } from '../../../core/resourceGraph';
import { FACTORY_TICK_SHADER } from '../../../core/shaders/create';
import { ShaderManager } from '../../../core/shaders/ShaderManager';
import { BufferType } from '../../../core/types';
import { instanceStreamBuffers } from '../../instancing/instanceStream';
import type { ComputeFrame, ComputeStage } from '../ComputeStage';
import {
  FACTORY_BINDINGS,
  FACTORY_EMIT,
  FACTORY_FINISH,
  FACTORY_PARAMS_BYTES,
  FACTORY_TICK_PHASES,
  factoryWorkgroups,
  packFactoryGraph,
  packFactoryParams,
  packFactoryState,
  type FactoryStateOffsets,
  type PackedTables,
  unpackFactoryState,
} from './factoryLayout';

type Kernel = (typeof FACTORY_TICK_PHASES)[number] | typeof FACTORY_EMIT | typeof FACTORY_FINISH;

interface FactoryDispatch {
  bindGroup: GPUBindGroup;
  ticks: number;
  nodeWorkgroups: number;
  lineWorkgroups: number;
}

/**
 * Runs the frame's factory simulations (shaders/compute/factory_tick.wgsl): the job's ticks,
 * three node-parallel dispatches each, then the belt items into the cargo instance stream and
 * the pipes' fluid into the fluid stream, which the factory's batches draw indirectly. The GPU holds the authoritative state; the CPU sends
 * a whole state when it replaces it (the first frame, after an edit) and reads it back when it
 * asks.
 *
 * Resources are the factory entity's: the packed graph, the state, the params and the record
 * counts. A graph is packed once (its object identity is its version) and uploaded when the
 * buffer holds another.
 */
export class FactoryStage implements ComputeStage {
  private readonly pipelines = new ComputePipelineCache(() => this.device);
  private layout?: GPUBindGroupLayout;
  private readonly dispatches: FactoryDispatch[] = [];
  private readonly paramData = new ArrayBuffer(FACTORY_PARAMS_BYTES);
  private readonly zero = new Uint32Array(2);
  private readonly packedGraphs = new WeakMap<FactoryGraphTables, PackedTables<string>>();
  // What each GPU copy holds: the graph a graph buffer was written from, the table layout a
  // state buffer was written with, and the state buffers with a readback on the way
  private readonly graphOf = new WeakMap<GPUBuffer, FactoryGraphTables>();
  private readonly stateLayoutOf = new WeakMap<GPUBuffer, FactoryStateOffsets>();
  private readonly reading = new WeakSet<GPUBuffer>();

  @Inject(ServiceTokens.WEBGPU_DEVICE) private accessor device!: GPUDevice;
  @Inject(ServiceTokens.BUFFER_MANAGER) private accessor bufferManager!: BufferManager;
  @Inject(ServiceTokens.BIND_GROUP_MANAGER) private accessor bindGroupManager!: BindGroupManager;
  @Inject(ServiceTokens.SHADER_MANAGER) private accessor shaderManager!: ShaderManager;

  async preload(frame: ComputeFrame): Promise<void> {
    if (frame.factories.length === 0) return;
    await Promise.all(this.kernels().map((kernel) => this.pipelines.compile(this.request(kernel))));
  }

  prepare(frame: ComputeFrame): boolean {
    this.dispatches.length = 0;
    for (const job of frame.factories) {
      const dispatch = this.prepareJob(job);
      if (dispatch) this.dispatches.push(dispatch);
    }
    return this.dispatches.length > 0;
  }

  encode(pass: GPUComputePassEncoder): void {
    const phases = FACTORY_TICK_PHASES.map((phase) => this.pipelines.get(this.request(phase)));
    for (const dispatch of this.dispatches) {
      pass.setBindGroup(0, dispatch.bindGroup);
      for (let tick = 0; tick < dispatch.ticks; tick++) {
        for (const pipeline of phases) {
          pass.setPipeline(pipeline);
          pass.dispatchWorkgroups(dispatch.nodeWorkgroups);
        }
      }
      pass.setPipeline(this.pipelines.get(this.request(FACTORY_EMIT)));
      pass.dispatchWorkgroups(dispatch.lineWorkgroups);
      pass.setPipeline(this.pipelines.get(this.request(FACTORY_FINISH)));
      pass.dispatchWorkgroups(1);
    }
  }

  private prepareJob(job: FactoryJob): FactoryDispatch | undefined {
    const owner = instanceKey(job, `factory_${job.entityId}`);
    const queue = this.device.queue;

    const graph = this.packedGraph(job);
    const graphBuffer = this.buffer(owner, 'graph', graph.data.byteLength, GPUBufferUsage.STORAGE);
    if (this.graphOf.get(graphBuffer) !== job.graph) {
      queue.writeBuffer(graphBuffer, 0, graph.data);
      this.graphOf.set(graphBuffer, job.graph);
    }

    let stateBuffer: GPUBuffer | undefined;
    if (job.state) {
      const state = packFactoryState(job.state);
      stateBuffer = this.buffer(owner, 'state', state.data.byteLength, GPUBufferUsage.STORAGE);
      queue.writeBuffer(stateBuffer, 0, state.data);
      this.stateLayoutOf.set(stateBuffer, state.offsets);
    } else {
      stateBuffer = this.bufferManager.getBuffer(scoped(owner, 'state'));
    }
    const stateLayout = stateBuffer && this.stateLayoutOf.get(stateBuffer);
    // Nothing to run before the CPU has sent a state
    if (!stateBuffer || !stateLayout) return undefined;
    if (job.readback) this.readback(stateBuffer, stateLayout, job.readback);

    const { cargo, fluid } = job;
    const stream = instanceStreamBuffers(this.bufferManager, cargo.stream);
    const fluidStream = instanceStreamBuffers(this.bufferManager, fluid.stream);
    const counts = this.buffer(owner, 'counts', this.zero.byteLength, GPUBufferUsage.STORAGE);
    queue.writeBuffer(counts, 0, this.zero);

    const records = (buffer: GPUBuffer) => buffer.size / (MESH_INSTANCE_FLOATS * 4);
    const params = this.buffer(owner, 'params', FACTORY_PARAMS_BYTES, GPUBufferUsage.UNIFORM);
    packFactoryParams(
      this.paramData,
      job.graph,
      graph.offsets,
      stateLayout,
      { draws: cargo.stream.draws, capacity: records(stream.records), height: cargo.height },
      {
        draws: fluid.stream.draws,
        capacity: records(fluidStream.records),
        height: fluid.height,
        radius: fluid.radius,
        scale: fluid.scale,
      },
    );
    queue.writeBuffer(params, 0, this.paramData);

    const id = scoped(owner, 'bindGroup');
    const bindGroup = this.bindGroupManager.createBindGroup(id, {
      layout: this.bindGroupLayout(),
      entries: [
        params,
        graphBuffer,
        stateBuffer,
        stream.records,
        counts,
        stream.args,
        fluidStream.records,
        fluidStream.args,
      ].map((buffer, binding) => ({ binding, resource: { buffer } })),
      label: id.id,
    });
    return {
      bindGroup,
      ticks: job.ticks,
      nodeWorkgroups: factoryWorkgroups(job.graph.nodeCount),
      lineWorkgroups: factoryWorkgroups(job.graph.lineCount),
    };
  }

  // The state as it stands now, before this frame's ticks: copied in a submission of its own,
  // which the queue orders ahead of the frame's. One readback per factory at a time; a request
  // while one is on the way is dropped, and the CPU asks again.
  private readback(
    stateBuffer: GPUBuffer,
    layout: FactoryStateOffsets,
    request: NonNullable<FactoryJob['readback']>,
  ): void {
    if (this.reading.has(stateBuffer)) return;
    this.reading.add(stateBuffer);
    this.bufferManager.readBuffer(stateBuffer).then(
      (data) => {
        this.reading.delete(stateBuffer);
        request.done(unpackFactoryState(new Int32Array(data), layout, request.into));
      },
      // The factory went away (its state buffer destroyed) or the device was lost
      () => this.reading.delete(stateBuffer),
    );
  }

  private packedGraph(job: FactoryJob): PackedTables<string> {
    let packed = this.packedGraphs.get(job.graph);
    if (!packed) {
      packed = packFactoryGraph(job.graph, job.cargo, job.fluid);
      this.packedGraphs.set(job.graph, packed);
    }
    return packed;
  }

  private buffer(owner: OwnedKey, part: string, size: number, usage: GPUBufferUsageFlags) {
    return this.bufferManager.sizedBuffer(scoped(owner, part), {
      type: usage & GPUBufferUsage.UNIFORM ? BufferType.UNIFORM : BufferType.STORAGE,
      size,
      usage: usage | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
  }

  private bindGroupLayout(): GPUBindGroupLayout {
    this.layout ??= this.device.createBindGroupLayout({
      label: 'factory_tick',
      entries: FACTORY_BINDINGS.map((type, binding) => ({
        binding,
        visibility: GPUShaderStage.COMPUTE,
        buffer: { type },
      })),
    });
    return this.layout;
  }

  private kernels(): Kernel[] {
    return [...FACTORY_TICK_PHASES, FACTORY_EMIT, FACTORY_FINISH];
  }

  private request(kernel: Kernel): ComputePipelineRequest {
    return {
      key: kernel,
      describe: () => ({
        label: `factory_${kernel}`,
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.bindGroupLayout()] }),
        compute: {
          module: this.shaderManager.getShaderModule(FACTORY_TICK_SHADER),
          entryPoint: kernel,
        },
      }),
    };
  }
}
