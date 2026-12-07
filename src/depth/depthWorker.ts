/// <reference lib="webworker" />
// Runs Depth Anything off the main thread. transformers.js is imported only here so it stays out
// of the main bundle. The photo never leaves the browser; only model files come from the CDN.
import { pipeline, RawImage } from '@huggingface/transformers';
import { DEPTH_MODEL, combineProgress } from './depthModel';
import type { DepthProgress, DepthRequest, DepthResponse } from './depthModel';

type DepthPipe = (image: RawImage) => Promise<{ predicted_depth: { dims: number[]; data: ArrayLike<number> } }>;

let pipePromise: Promise<DepthPipe> | null = null;

async function hasWebGpu(): Promise<boolean> {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    return !!gpu && !!(await gpu.requestAdapter());
  } catch { return false; }
}

function getPipe(report: (p: DepthProgress) => void): Promise<DepthPipe> {
  pipePromise ??= (async () => {
    const gpu = await hasWebGpu();
    const p = await pipeline('depth-estimation', DEPTH_MODEL, {
      device: gpu ? 'webgpu' : 'wasm',
      dtype: gpu ? 'fp16' : 'q8',
      progress_callback: (info) => {
        if (info.status === 'progress_total') report({ phase: 'download', fraction: combineProgress(info.files) });
      },
    });
    return p as unknown as DepthPipe;
  })();
  // A failed load must be retryable.
  pipePromise.catch(() => { pipePromise = null; });
  return pipePromise;
}

self.onmessage = async (e: MessageEvent<DepthRequest>) => {
  const { id, photo } = e.data;
  const post = (m: DepthResponse, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
  try {
    const pipe = await getPipe((progress) => post({ id, type: 'progress', progress }));
    post({ id, type: 'progress', progress: { phase: 'running' } });
    const image = await RawImage.fromBlob(photo);
    const { predicted_depth: t } = await pipe(image);
    const [height, width] = t.dims.slice(-2);
    const data = Float32Array.from(t.data);
    post({ id, type: 'done', width, height, data }, [data.buffer]);
  } catch (err) {
    console.error(err);
    post({ id, type: 'error', message: "Couldn't estimate depth for this photo. You can still paint the foreground by hand." });
  }
};
