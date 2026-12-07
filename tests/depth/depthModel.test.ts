import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { combineProgress, downsampleDepth, estimateDepth } from '../../src/depth/depthModel';
import type { DepthProgress } from '../../src/depth/depthModel';

describe('combineProgress', () => {
  it('is 0 with no files', () => expect(combineProgress({})).toBe(0));
  it('weights by bytes across files', () => {
    expect(combineProgress({ a: { loaded: 5, total: 10 }, b: { loaded: 0, total: 30 } })).toBe(0.125);
  });
  it('ignores files with total 0', () => {
    expect(combineProgress({ a: { loaded: 5, total: 10 }, b: { loaded: 9, total: 0 } })).toBe(0.5);
  });
});

class FakeWorker extends EventTarget {
  static script: (w: FakeWorker, req: { id: number }) => void = () => {};
  postMessage(req: { id: number }) { queueMicrotask(() => FakeWorker.script(this, req)); }
  emit(data: unknown) { this.dispatchEvent(new MessageEvent('message', { data })); }
  terminate() {}
}

describe('estimateDepth', () => {
  const g = globalThis as unknown as { Worker?: unknown };
  let original: unknown;
  beforeEach(() => { original = g.Worker; g.Worker = FakeWorker; });
  afterEach(() => { g.Worker = original; });
  const photo = new Blob(['x']);

  it('forwards progress in order and resolves the DepthMap', async () => {
    const data = new Float32Array([1, 2, 3, 4]);
    FakeWorker.script = (w, { id }) => {
      w.emit({ id, type: 'progress', progress: { phase: 'download', fraction: 0.5 } });
      w.emit({ id: id + 99, type: 'progress', progress: { phase: 'download', fraction: 0.9 } });
      w.emit({ id, type: 'progress', progress: { phase: 'running' } });
      w.emit({ id, type: 'done', width: 2, height: 2, data });
    };
    const seen: DepthProgress[] = [];
    const map = await estimateDepth(photo, (p) => seen.push(p));
    expect(map).toEqual({ width: 2, height: 2, data });
    expect(seen).toEqual([{ phase: 'download', fraction: 0.5 }, { phase: 'running' }]);
  });

  it('rejects with the worker error message', async () => {
    FakeWorker.script = (w, { id }) => w.emit({ id, type: 'error', message: 'nope, plainly' });
    await expect(estimateDepth(photo)).rejects.toThrow('nope, plainly');
  });

  it('rejects with the download message when the worker script fails', async () => {
    FakeWorker.script = (w) => w.dispatchEvent(new Event('error'));
    await expect(estimateDepth(photo)).rejects.toThrow(
      "Couldn't download the foreground model. Check the connection; you can still paint the foreground by hand.",
    );
  });
});

describe('downsampleDepth', () => {
  it('returns small maps unchanged', () => {
    const m = { width: 4, height: 2, data: new Float32Array(8) };
    expect(downsampleDepth(m, 640)).toBe(m);
  });
  it('area-averages to the max long edge, keeping aspect', () => {
    const data = new Float32Array(8 * 4);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 8; x++) data[y * 8 + x] = x < 4 ? 1 : 3;
    const out = downsampleDepth({ width: 8, height: 4, data }, 4);
    expect(out.width).toBe(4);
    expect(out.height).toBe(2);
    expect(Array.from(out.data)).toEqual([1, 1, 3, 3, 1, 1, 3, 3]);
  });
  it('averages 2x2 blocks', () => {
    const out = downsampleDepth({ width: 2, height: 2, data: new Float32Array([0, 2, 4, 6]) }, 1);
    expect(out.width).toBe(1);
    expect(out.data[0]).toBe(3);
  });
});
