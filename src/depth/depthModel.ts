/// <reference types="vite/client" />
import type { DepthMap } from '../calc/foreground';

/** The one place the depth model id lives. */
export const DEPTH_MODEL = 'onnx-community/depth-anything-v2-small';

export type DepthProgress = { phase: 'download'; fraction: number } | { phase: 'running' };

export interface DepthRequest { id: number; photo: Blob }
export type DepthResponse =
  | { id: number; type: 'progress'; progress: DepthProgress }
  | { id: number; type: 'done'; width: number; height: number; data: Float32Array }
  | { id: number; type: 'error'; message: string };

const DOWNLOAD_FAILED = "Couldn't download the foreground model. Check the connection; you can still paint the foreground by hand.";

/** Aggregate per-file byte progress into 0..1. Files with no known total are ignored. */
export function combineProgress(files: Record<string, { loaded: number; total: number }>): number {
  let loaded = 0, total = 0;
  for (const f of Object.values(files)) {
    if (!(f.total > 0)) continue;
    loaded += Math.min(f.loaded, f.total);
    total += f.total;
  }
  return total > 0 ? loaded / total : 0;
}

let worker: Worker | null = null;
let nextId = 1;

function getWorker(): Worker {
  worker ??= new Worker(new URL('./depthWorker.ts', import.meta.url), { type: 'module' });
  return worker;
}

/** Estimate relative inverse depth (larger = closer) for a photo, in a web worker. */
export function estimateDepth(photo: Blob, onProgress?: (p: DepthProgress) => void): Promise<DepthMap> {
  return new Promise<DepthMap>((resolve, reject) => {
    let w: Worker;
    try { w = getWorker(); } catch { reject(new Error(DOWNLOAD_FAILED)); return; }
    const id = nextId++;
    const cleanup = () => { w.removeEventListener('message', onMessage); w.removeEventListener('error', onError); };
    const onMessage = (e: MessageEvent<DepthResponse>) => {
      const m = e.data;
      if (m.id !== id) return;
      if (m.type === 'progress') { onProgress?.(m.progress); return; }
      cleanup();
      if (m.type === 'done') resolve({ width: m.width, height: m.height, data: m.data });
      else reject(new Error(m.message));
    };
    const onError = () => {
      cleanup();
      // The worker script failed to load or crashed; drop it so the next try starts fresh.
      if (worker === w) { w.terminate(); worker = null; }
      reject(new Error(DOWNLOAD_FAILED));
    };
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    w.postMessage({ id, photo } satisfies DepthRequest);
  });
}

// Dev-only console hook (the worker also imports this module, where there is no window).
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __estimateDepth: typeof estimateDepth }).__estimateDepth = estimateDepth;
