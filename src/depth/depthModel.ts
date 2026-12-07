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

export const DOWNLOAD_FAILED = "Couldn't download the foreground model. Check the connection; you can still paint the foreground by hand.";

/** Longest edge (px) of the depth map posted back; the foreground fit only needs a coarse map. */
export const MAX_DEPTH_EDGE = 640;

/** Area-average downsample so the long edge is at most maxEdge. Returns the input if already small. */
export function downsampleDepth(map: DepthMap, maxEdge = MAX_DEPTH_EDGE): DepthMap {
  const long = Math.max(map.width, map.height);
  if (long <= maxEdge) return map;
  const k = maxEdge / long;
  const w = Math.max(1, Math.round(map.width * k)), h = Math.max(1, Math.round(map.height * k));
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * map.height / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * map.height / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * map.width / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * map.width / w));
      let sum = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) sum += map.data[yy * map.width + xx];
      out[y * w + x] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return { width: w, height: h, data: out };
}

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
