import type { Project, RoomSetup } from '../model/types';
import type { PhotoStore } from '../model/photoStore';
import { solveProjectRoom } from '../calc/calibration';
import { fitForeground } from '../calc/foreground';
import { maskSize, maskToRGBA, rgbaToMask, type MaskImage } from '../calc/mask';
import { estimateDepth } from '../depth/depthModel';
import { button, el } from './fields';
import { isRoomSolved } from './roomPanel';
import { prunePhotosFor, type Store } from './projectList';

export type ForegroundStatus =
  | { state: 'none' | 'detecting'; fraction?: number }
  | { state: 'ready' }
  | { state: 'failed'; message: string };

export interface ForegroundDeps {
  project: () => Project;
  photos: PhotoStore;
  store: Store;
  viewport: { setForeground(m: { key: string; canvas: HTMLCanvasElement } | null): void };
  /** The project changed (a mask was attached): recompute, refresh and save now. */
  changed: () => void;
  estimate?: typeof estimateDepth;
  toPng?: (m: MaskImage) => Promise<Blob>;
  fromPng?: (b: Blob) => Promise<MaskImage>;
}

const MISSING = "The room photo isn't stored in this browser any more.";
const FAILED = "Couldn't find the foreground.";
const NONE: ForegroundStatus = { state: 'none' };

function maskCanvas(m: MaskImage): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = m.width;
  c.height = m.height;
  const ctx = c.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(m.width, m.height);
    img.data.set(maskToRGBA(m).data);
    ctx.putImageData(img, 0, 0);
  }
  return c;
}

async function canvasToPng(m: MaskImage): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => maskCanvas(m).toBlob(resolve, 'image/png'));
  if (!blob) throw new Error("Couldn't encode the foreground mask.");
  return blob;
}

async function pngToMask(b: Blob): Promise<MaskImage> {
  const bitmap = await createImageBitmap(b);
  try {
    const c = document.createElement('canvas');
    c.width = bitmap.width;
    c.height = bitmap.height;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error("Couldn't read the foreground mask.");
    ctx.drawImage(bitmap, 0, 0);
    return rgbaToMask(ctx.getImageData(0, 0, c.width, c.height));
  } finally {
    bitmap.close();
  }
}

/** The room panel's foreground line for a status. */
export function renderForegroundLine(s: ForegroundStatus, retry: () => void): HTMLElement {
  const p = el('p', `room-foreground ${s.state}`);
  if (s.state === 'detecting') {
    p.textContent = `Finding the foreground…${s.fraction === undefined ? '' : ` ${Math.round(s.fraction * 100)}%`}`;
  } else if (s.state === 'failed') {
    p.append(el('span', '', s.message), ' ', button('Try again', retry, 'btn btn-quiet btn-small'));
  } else {
    p.textContent = s.state === 'ready' ? 'Foreground: detected' : 'Foreground: none found';
  }
  return p;
}

interface Loaded { key: string; mask: MaskImage; canvas: HTMLCanvasElement; found: boolean }

/**
 * Owns the room's occlusion mask: detects it once per photo per session after calibration,
 * loads a stored one, pushes it to the viewport, and keeps the panel's status line current.
 */
export function createForegroundController(deps: ForegroundDeps) {
  const estimate = deps.estimate ?? estimateDepth;
  const toPng = deps.toPng ?? canvasToPng;
  const fromPng = deps.fromPng ?? pngToMask;
  const tried = new Set<string>();                    // photo keys detection has started for this session
  const runs = new Map<string, ForegroundStatus>();   // photo key → detecting / failed
  const unreadable = new Set<string>();               // stored mask keys that couldn't be used
  let loaded: Loaded | null = null;
  let loading: string | null = null;
  let shown: string | null | undefined; // undefined: nothing pushed yet
  let lineEl: HTMLElement | null = null;

  function show(m: Loaded | null): void {
    const key = m?.key ?? null;
    if (key === shown) return;
    shown = key;
    deps.viewport.setForeground(m && { key: m.key, canvas: m.canvas });
  }

  function update(): void {
    if (lineEl?.isConnected) lineEl.replaceWith(line());
  }

  function setRun(photoKey: string, s: ForegroundStatus | null): void {
    if (s) runs.set(photoKey, s); else runs.delete(photoKey);
    update();
  }

  const asLoaded = (key: string, mask: MaskImage): Loaded =>
    ({ key, mask, canvas: maskCanvas(mask), found: mask.data.some((v) => v !== 0) });

  /** A stored mask that can't be read or is the wrong size counts as none; its key is left alone. */
  function load(room: RoomSetup, key: string): void {
    if (loaded?.key === key) { show(loaded); return; }
    show(null);
    if (unreadable.has(key) || loading === key) return;
    loading = key;
    const size = maskSize(room.photo);
    (async () => {
      const blob = await deps.photos.get(key);
      if (!blob) throw new Error('missing');
      const m = await fromPng(blob);
      if (m.width !== size.width || m.height !== size.height || m.data.length !== m.width * m.height) throw new Error('size');
      return asLoaded(key, m);
    })().then((l) => { loaded = l; }, () => { unreadable.add(key); }).finally(() => {
      if (loading === key) loading = null;
      sync();
      update();
    });
  }

  async function detect(p: Project, room: RoomSetup): Promise<void> {
    const photoKey = room.photo.key;
    const current = () => deps.project() === p && p.room?.photo.key === photoKey;
    tried.add(photoKey);
    setRun(photoKey, { state: 'detecting' });
    try {
      const blob = await deps.photos.get(photoKey);
      if (!blob) throw new Error(MISSING);
      const depth = await estimate(blob, (pr) => {
        if (runs.get(photoKey)?.state === 'detecting') setRun(photoKey, { state: 'detecting', fraction: pr.phase === 'download' ? pr.fraction : undefined });
      });
      if (!current() || !p.room) { tried.delete(photoKey); setRun(photoKey, null); return; }
      const solved = solveProjectRoom(p.room);
      if (!solved.ok) throw new Error(solved.reason);
      const fit = fitForeground(depth, solved.camera, p.room, p.room.photo);
      if (!fit.ok) throw new Error(fit.reason);
      const key = await deps.photos.put(await toPng(fit.mask));
      // Dropped if the project or its photo changed meanwhile; the orphan blob is pruned later.
      if (!current() || !p.room) { tried.delete(photoKey); setRun(photoKey, null); return; }
      p.room.mask = key;
      loaded = asLoaded(key, fit.mask);
      setRun(photoKey, null);
      deps.changed();
      sync();
      prunePhotosFor(deps.store, deps.photos, key);
    } catch (e) {
      setRun(photoKey, { state: 'failed', message: e instanceof Error && e.message ? e.message : FAILED });
    }
  }

  /** Cheap; runs on every refresh. */
  function sync(): void {
    const p = deps.project();
    const room = p.room;
    if (!room) { show(null); return; }
    if (room.mask) { load(room, room.mask); return; }
    show(null);
    if (!tried.has(room.photo.key) && isRoomSolved(room)) void detect(p, room);
  }

  function status(): ForegroundStatus {
    const room = deps.project().room;
    if (!room) return NONE;
    if (room.mask) {
      if (loaded?.key === room.mask) return loaded.found ? { state: 'ready' } : NONE;
      return unreadable.has(room.mask) ? NONE : { state: 'ready' };
    }
    return runs.get(room.photo.key) ?? NONE;
  }

  function retry(): void {
    const room = deps.project().room;
    if (!room) return;
    tried.delete(room.photo.key);
    runs.delete(room.photo.key);
    sync();
    update();
  }

  /** The status line, kept current in place as detection progresses. */
  function line(): HTMLElement {
    lineEl = renderForegroundLine(status(), retry);
    return lineEl;
  }

  /** Opens the brush editor (Task 7). */
  function edit(): void { /* placeholder until the editor exists */ }

  return { sync, status, edit, line };
}
