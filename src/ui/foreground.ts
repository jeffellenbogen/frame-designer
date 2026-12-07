import type { Project, RoomSetup } from '../model/types';
import { isPhotoHeld, type PhotoStore } from '../model/photoStore';
import { solveProjectRoom } from '../calc/calibration';
import { fitForeground, type DepthMap } from '../calc/foreground';
import { emptyMask, maskSize, maskToRGBA, rgbaToMask, type MaskImage } from '../calc/mask';
import { estimateDepth } from '../depth/depthModel';
import { button, el } from './fields';
import { openMaskEditor } from './maskEditor';
import { photoToCanvas } from './roomPhoto';
import { isRoomSolved } from './roomPanel';
import { referencedPhotoKeys, type Store } from './projectList';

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
  /** The decoded room photo for a key (the room controller's cache); decodes from `photos` if not given. */
  photo?: (key: string) => Promise<HTMLCanvasElement>;
  /** Shows a message the user must see (the app's banner). */
  error?: (message: string) => void;
}

const MISSING = "The room photo isn't stored in this browser any more.";
const FAILED = "Couldn't find the foreground.";
const CHANGED = 'The room photo changed while the editor was open.';
const LINK = 'btn btn-quiet btn-small';
const NONE: ForegroundStatus = { state: 'none' };
/** How long calibration must stay still before an auto-detected mask is refitted to it. */
export const REFIT_MS = 400;

/** Everything solveProjectRoom (and so the fit) depends on. */
const cameraSig = (r: RoomSetup) =>
  JSON.stringify([r.lines, r.wallHeight, r.leftWidth, r.rightWidth, r.focal35, r.photo.width, r.photo.height]);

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

/** The room panel's foreground line for a status. `edit(true)` paints by hand from an empty mask. */
export function renderForegroundLine(s: ForegroundStatus, retry: () => void, edit: (blank?: boolean) => void): HTMLElement {
  const p = el('p', `room-foreground ${s.state}`);
  if (s.state === 'detecting') {
    p.textContent = `Finding the foreground…${s.fraction === undefined ? '' : ` ${Math.round(s.fraction * 100)}%`}`;
  } else if (s.state === 'failed') {
    p.append(el('span', '', s.message), ' ', button('Try again', retry, LINK), ' · ', button('Paint by hand…', () => edit(true), LINK));
  } else {
    p.append(el('span', '', s.state === 'ready' ? 'Foreground: detected' : 'Foreground: none found'), ' · ', button('Edit…', () => edit(), LINK));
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
  const photoCanvas = deps.photo ?? (async (key: string) => {
    const blob = await deps.photos.get(key);
    if (!blob) throw new Error(MISSING);
    return photoToCanvas(blob);
  });
  const tried = new Set<string>();                    // photo keys detection has started for this session
  const runs = new Map<string, ForegroundStatus>();   // photo key → detecting / failed
  const unreadable = new Set<string>();               // stored mask keys that couldn't be used
  let loaded: Loaded | null = null;
  let loading: string | null = null;
  let shown: string | null | undefined; // undefined: nothing pushed yet
  let lineEl: HTMLElement | null = null;
  let depthCache: { photoKey: string; depth: DepthMap } | null = null; // the latest model output, this session
  let auto: { key: string; sig: string } | null = null;  // the mask this session fitted itself, and its camera
  let fitted: { photoKey: string; sig: string } | null = null; // the camera last fitted from the cache, ok or not
  let refit: { sig: string; timer: ReturnType<typeof setTimeout> } | null = null;
  let fitting = false;
  let inflight: { photoKey: string; promise: Promise<DepthMap> } | null = null;

  const current = (p: Project, photoKey: string) => deps.project() === p && p.room?.photo.key === photoKey;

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
    })().then((l) => { if (deps.project().room?.mask === key) loaded = l; }, () => { unreadable.add(key); }).finally(() => {
      if (loading === key) loading = null;
      sync();
      update();
    });
  }

  /** One model run per photo at a time: a second request while one is running waits for it. */
  function depthFor(photoKey: string): Promise<DepthMap> {
    if (depthCache?.photoKey === photoKey) return Promise.resolve(depthCache.depth);
    if (inflight?.photoKey === photoKey) return inflight.promise;
    const promise = estimateFor(photoKey).finally(() => { if (inflight?.promise === promise) inflight = null; });
    inflight = { photoKey, promise };
    return promise;
  }

  async function estimateFor(photoKey: string): Promise<DepthMap> {
    const blob = await deps.photos.get(photoKey);
    if (!blob) throw new Error(MISSING);
    const depth = await estimate(blob, (pr) => {
      if (runs.get(photoKey)?.state === 'detecting') setRun(photoKey, { state: 'detecting', fraction: pr.phase === 'download' ? pr.fraction : undefined });
    });
    depthCache = { photoKey, depth };
    return depth;
  }

  /** Fits the depth map to the room's current camera; throws with the reason when it can't. */
  function fitNow(room: RoomSetup, depth: DepthMap): { mask: MaskImage; sig: string } {
    const solved = solveProjectRoom(room);
    if (!solved.ok) throw new Error(solved.reason);
    const fit = fitForeground(depth, solved.camera, room, room.photo);
    if (!fit.ok) throw new Error(fit.reason);
    return { mask: fit.mask, sig: cameraSig(room) };
  }

  /**
   * Stores a mask and attaches it to `p` if it still shows `photoKey` and, unless `from` is undefined,
   * still has the mask `from` (so an auto fit never overwrites a mask saved meanwhile). False when
   * dropped; the orphan blob is pruned in a later session. `autoSig` is the camera an auto-fitted
   * mask was made with, or null for a mask the user made, which is then never refitted automatically.
   * The mask it replaces is deleted if nothing else uses it.
   */
  async function attach(p: Project, photoKey: string, mask: MaskImage, autoSig: string | null, from?: string | null): Promise<boolean> {
    const key = await deps.photos.put(await toPng(mask));
    if (!current(p, photoKey) || !p.room || (from !== undefined && p.room.mask !== from)) return false;
    const replaced = p.room.mask;
    p.room.mask = key;
    loaded = asLoaded(key, mask);
    auto = autoSig === null ? null : { key, sig: autoSig };
    runs.delete(photoKey);
    deps.changed();
    sync();
    update();
    if (replaced) dropMask(replaced);
    return true;
  }

  /** Deletes a superseded mask, unless the open room or a saved project still uses it (checked now, at delete time). */
  function dropMask(key: string): void {
    if (deps.project().room?.mask === key || isPhotoHeld(key) || referencedPhotoKeys(deps.store).has(key)) return;
    deps.photos.remove(key).catch(() => { /* best-effort */ });
  }

  const failure = (e: unknown): ForegroundStatus => ({ state: 'failed', message: e instanceof Error && e.message ? e.message : FAILED });

  /** Estimates depth and fits it, replacing the mask `from` (none, or a failed refit's auto mask). */
  async function detect(p: Project, room: RoomSetup, from: string | null = null): Promise<void> {
    const photoKey = room.photo.key;
    tried.add(photoKey);
    setRun(photoKey, { state: 'detecting' });
    try {
      const depth = await depthFor(photoKey);
      if (current(p, photoKey) && p.room && p.room.mask === from) {
        fitted = { photoKey, sig: cameraSig(p.room) };
        const r = fitNow(p.room, depth);
        if (await attach(p, photoKey, r.mask, r.sig, from)) return;
      }
      // Dropped: the project, its photo or its mask changed meanwhile. Start again for whatever is open now.
      tried.delete(photoKey);
      setRun(photoKey, null);
      sync();
    } catch (e) {
      setRun(photoKey, failure(e));
    }
  }

  function cancelRefit(): void {
    if (refit) clearTimeout(refit.timer);
    refit = null;
  }

  /**
   * True when the cached depth map should be fitted again to the open room's camera: the room is
   * calibrated, its camera hasn't been fitted yet, and either its mask is this session's auto fit
   * from another camera (a refit), or it has no mask because the last fit failed (a retry).
   */
  function needsFit(room: RoomSetup | null): room is RoomSetup {
    if (!room || depthCache?.photoKey !== room.photo.key) return false;
    const sig = cameraSig(room);
    if (fitted?.photoKey === room.photo.key && fitted.sig === sig) return false;
    const refitting = !!auto && room.mask === auto.key && sig !== auto.sig;
    const retrying = room.mask === null && runs.get(room.photo.key)?.state === 'failed';
    return (refitting || retrying) && isRoomSolved(room);
  }

  /** Debounced: dragging calibration lines refits once they settle. */
  function scheduleFit(room: RoomSetup | null): void {
    if (!needsFit(room)) { cancelRefit(); return; }
    const sig = cameraSig(room);
    if (fitting || refit?.sig === sig) return;
    cancelRefit();
    refit = { sig, timer: setTimeout(() => { refit = null; void runFit(); }, REFIT_MS) };
  }

  /** Fits the cached depth map to the current camera. On failure the old mask stays, with a failed status. */
  async function runFit(): Promise<void> {
    const p = deps.project();
    const room = p.room;
    if (!needsFit(room) || !depthCache) return;
    const photoKey = room.photo.key, from = room.mask;
    fitted = { photoKey, sig: cameraSig(room) }; // this camera, captured before any await
    fitting = true;
    try {
      const r = fitNow(room, depthCache.depth);
      await attach(p, photoKey, r.mask, r.sig, from);
    } catch (e) {
      if (current(p, photoKey) && p.room?.mask === from) setRun(photoKey, failure(e));
    } finally {
      fitting = false;
      sync();
    }
  }

  /**
   * Stores a mask the user made (Task 7's brush editor) for the open room: sets `room.mask`, shows it,
   * drops the old key, and clears the auto record so it is never refitted. Rejects if storing fails.
   */
  async function saveEdited(mask: MaskImage): Promise<void> {
    const p = deps.project();
    if (!p.room) return;
    cancelRefit();
    await attach(p, p.room.photo.key, mask, null);
  }

  /** Cheap; runs on every refresh. */
  function sync(): void {
    const p = deps.project();
    const room = p.mode === 'room' ? p.room : null; // no detection for a room kept in another mode
    scheduleFit(room);
    if (!room) { show(null); return; }
    if (room.mask) { load(room, room.mask); return; }
    show(null);
    if (!tried.has(room.photo.key) && isRoomSolved(room)) void detect(p, room);
  }

  function status(): ForegroundStatus {
    const p = deps.project();
    const room = p.mode === 'room' ? p.room : null;
    if (!room) return NONE;
    const run = runs.get(room.photo.key);
    // A failed refit keeps showing the old auto mask, but says it failed.
    if (run?.state === 'failed' && room.mask && room.mask === auto?.key) return run;
    if (room.mask) {
      if (loaded?.key === room.mask) return loaded.found ? { state: 'ready' } : NONE;
      return unreadable.has(room.mask) ? NONE : { state: 'detecting' }; // still loading
    }
    return run ?? NONE;
  }

  function retry(): void {
    const p = deps.project();
    const room = p.mode === 'room' ? p.room : null;
    if (!room) return;
    fitted = null;
    if (room.mask) {
      if (runs.get(room.photo.key)?.state !== 'failed' || room.mask !== auto?.key) return;
      cancelRefit();
      if (needsFit(room as RoomSetup | null)) void runFit(); // a failed refit: fit again now (no narrowing wanted)
      else if (cameraSig(room) === auto.sig) setRun(room.photo.key, null); // back on the camera the mask fits
      else void detect(p, room, room.mask); // no depth map cached for this photo any more: estimate again
      return;
    }
    tried.delete(room.photo.key);
    runs.delete(room.photo.key);
    sync();
    update();
  }

  /** The status line, kept current in place as detection progresses. */
  function line(): HTMLElement {
    lineEl = renderForegroundLine(status(), retry, edit);
    return lineEl;
  }

  /** "Detect again" in the editor: estimates (or reuses this session's depth) and fits now, whatever was tried before. */
  async function detectAgain(p: Project, photoKey: string): Promise<MaskImage> {
    const depth = await depthFor(photoKey);
    if (!current(p, photoKey) || !p.room) throw new Error(CHANGED);
    return fitNow(p.room, depth).mask;
  }

  /** Opens the brush editor on the room's mask, or on an empty one when `blank` (or there is none). */
  function edit(blank = false): void {
    const p = deps.project();
    if (!p.room) return;
    const photoKey = p.room.photo.key;
    photoCanvas(photoKey).then((photo) => {
      const room = p.room;
      if (!current(p, photoKey) || !room) return;
      const mask = !blank && room.mask && loaded?.key === room.mask ? loaded.mask : emptyMask(maskSize(room.photo));
      openMaskEditor({
        photo, mask,
        detect: () => detectAgain(p, photoKey),
        onSave: (m) => (current(p, photoKey) ? saveEdited(m) : Promise.reject(new Error(CHANGED))),
      });
    }, (e: unknown) => deps.error?.(e instanceof Error && e.message ? e.message : "Couldn't load the room photo."));
  }

  return { sync, status, edit, line, saveEdited };
}
