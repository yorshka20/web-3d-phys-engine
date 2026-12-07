import { describe, expect, it } from 'vitest';
import { ownedKey, ResourceGraph, scoped } from '../resourceGraph';

function store() {
  const forgotten: string[] = [];
  return { forgotten, owner: { forget: (id: string) => forgotten.push(id) } };
}

describe('ResourceGraph', () => {
  it('releases what a key holds when the last root holding the key is released', () => {
    const graph = new ResourceGraph();
    const { owner, forgotten } = store();
    const buffer = {};
    const id = scoped(ownedKey('gltf_a_m0_p0'), 'vertices');
    graph.track(id.id, buffer, owner, id.key.key);
    graph.hold('gltf_a_m0_p0', 'asset:a');
    graph.hold('gltf_a_m0_p0', 'asset:b');

    graph.release('asset:a');
    expect(graph.collect()).toEqual([]);
    expect(graph.has(id.id)).toBe(true);

    graph.release('asset:b');
    expect(graph.collect()).toEqual([buffer]);
    expect(forgotten).toEqual([id.id]);
    expect(graph.has('gltf_a_m0_p0')).toBe(false);
  });

  it('releases a bind group with any resource it needs', () => {
    const graph = new ResourceGraph();
    const { owner } = store();
    const texture = {};
    const bindGroup = {};
    graph.track('asset:t.png/srgb', texture, owner, 'asset:t.png');
    graph.track('mat/bind', bindGroup, owner);
    graph.need('mat/bind', 'asset:t.png/srgb');

    graph.release('asset:t.png');
    expect(graph.collect()).toEqual([texture, bindGroup]);
  });

  it('never releases what no one ever held', () => {
    const graph = new ResourceGraph();
    const { owner } = store();
    graph.track('default_white', {}, owner);
    graph.release('entity:1');
    expect(graph.collect()).toEqual([]);
    expect(graph.has('default_white')).toBe(true);
  });

  it('defers releases to collect, so a frame still encoding keeps its resources', () => {
    const graph = new ResourceGraph();
    const { owner, forgotten } = store();
    graph.track('gltf_1_i0/mvp', {}, owner, 'gltf_1_i0');
    graph.hold('gltf_1_i0', 'entity:1');
    graph.release('entity:1');
    expect(forgotten).toEqual([]);
    graph.collect();
    expect(forgotten).toEqual(['gltf_1_i0/mvp']);
  });

  it('retires a replaced resource from the cache at once and destroys it at collect', () => {
    const graph = new ResourceGraph();
    const { owner, forgotten } = store();
    const old = {};
    graph.track('batch/instances', old, owner, 'batch');
    graph.retire('batch/instances');
    expect(forgotten).toEqual(['batch/instances']);
    expect(graph.collect()).toEqual([old]);
  });
});
