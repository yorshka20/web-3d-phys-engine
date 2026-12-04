import { describe, expect, it, vi } from 'vitest';
import { RenderPipelineCache } from '../RenderPipelineCache';

function fakeDevice() {
  let resolveAsync: ((pipeline: GPURenderPipeline) => void) | undefined;
  const device = {
    createRenderPipeline: vi.fn(() => ({ kind: 'sync' }) as unknown as GPURenderPipeline),
    createRenderPipelineAsync: vi.fn(
      () =>
        new Promise<GPURenderPipeline>((resolve) => {
          resolveAsync = resolve;
        }),
    ),
  };
  return {
    device: device as unknown as GPUDevice,
    calls: device,
    finishCompile: () => resolveAsync!({ kind: 'async' } as unknown as GPURenderPipeline),
  };
}

const request = (key: string) => ({
  key,
  describe: () => ({}) as GPURenderPipelineDescriptor,
});

describe('RenderPipelineCache', () => {
  it('serves a compiled pipeline to the frame path without building it again', async () => {
    const { device, calls, finishCompile } = fakeDevice();
    const cache = new RenderPipelineCache(() => device);
    const compiling = cache.compile(request('a'));
    finishCompile();
    const compiled = await compiling;
    expect(cache.get(request('a'))).toBe(compiled);
    expect(calls.createRenderPipeline).not.toHaveBeenCalled();
  });

  it('compiles a key once however often it is preloaded', async () => {
    const { device, calls, finishCompile } = fakeDevice();
    const cache = new RenderPipelineCache(() => device);
    const first = cache.compile(request('a'));
    const second = cache.compile(request('a'));
    finishCompile();
    expect(await first).toBe(await second);
    expect(calls.createRenderPipelineAsync).toHaveBeenCalledTimes(1);
  });

  it('keeps the pipeline a frame built while the compile was in flight', async () => {
    const { device, finishCompile } = fakeDevice();
    const cache = new RenderPipelineCache(() => device);
    const compiling = cache.compile(request('a'));
    const built = cache.get(request('a'));
    finishCompile();
    expect(await compiling).toBe(built);
    expect(cache.get(request('a'))).toBe(built);
  });
});
