/// <reference lib="webworker" />
// Runs Depth Anything off the main thread. transformers.js is imported only here so it stays out
// of the main bundle. The photo never leaves the browser; only model files come from the CDN.
import { pipeline, RawImage } from '@huggingface/transformers';
import { DEPTH_MODEL, DOWNLOAD_FAILED, combineProgress, downsampleDepth } from './depthModel';
import type { DepthProgress, DepthRequest, DepthResponse } from './depthModel';

type DepthTensor = { type: string; dims: number[]; data: ArrayLike<number>; to(type: 'float32'): DepthTensor };
type DepthPipe = (image: RawImage) => Promise<{ predicted_depth: DepthTensor }>;

let pipePromise: Promise<DepthPipe> | null = null;

/** WebGPU + fp16 only when the adapter really supports fp16 shaders. */
async function hasWebGpuFp16(): Promise<boolean> {
  try {
    const gpu = (navigator as unknown as {
      gpu?: { requestAdapter(): Promise<{ features?: { has(f: string): boolean } } | null> };
    }).gpu;
    const adapter = gpu ? await gpu.requestAdapter() : null;
    return !!adapter && !!adapter.features?.has('shader-f16');
  } catch { return false; }
}

function getPipe(report: (p: DepthProgress) => void): Promise<DepthPipe> {
  const load = (device: 'webgpu' | 'wasm') => pipeline('depth-estimation', DEPTH_MODEL, {
    device,
    dtype: device === 'webgpu' ? 'fp16' : 'q8',
    progress_callback: (info) => {
      if (info.status === 'progress_total') report({ phase: 'download', fraction: combineProgress(info.files) });
    },
  }) as unknown as Promise<DepthPipe>;
  pipePromise ??= (async () => {
    if (await hasWebGpuFp16()) {
      try { return await load('webgpu'); } catch (err) { console.warn('WebGPU depth model failed; using wasm', err); }
    }
    return load('wasm');
  })();
  // A failed load must be retryable.
  const mine = pipePromise;
  mine.catch(() => { if (pipePromise === mine) pipePromise = null; });
  return mine;
}

self.onmessage = async (e: MessageEvent<DepthRequest>) => {
  const { id, photo } = e.data;
  const post = (m: DepthResponse, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
  let pipe: DepthPipe;
  try {
    pipe = await getPipe((progress) => post({ id, type: 'progress', progress }));
  } catch (err) {
    console.error(err);
    post({ id, type: 'error', message: DOWNLOAD_FAILED });
    return;
  }
  try {
    post({ id, type: 'progress', progress: { phase: 'running' } });
    const image = await RawImage.fromBlob(photo);
    let { predicted_depth: t } = await pipe(image);
    if (t.type !== 'float32') t = t.to('float32');
    const [height, width] = t.dims.slice(-2);
    const small = downsampleDepth({ width, height, data: Float32Array.from(t.data) });
    post({ id, type: 'done', width: small.width, height: small.height, data: small.data }, [small.data.buffer]);
  } catch (err) {
    console.error(err);
    post({ id, type: 'error', message: "Couldn't estimate depth for this photo. You can still paint the foreground by hand." });
  }
};
