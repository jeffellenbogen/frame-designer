import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createForegroundController, REFIT_MS } from '../src/ui/foreground';
import { pixelToWall, solveProjectRoom, type RoomCamera } from '../src/calc/calibration';
import type { DepthMap } from '../src/calc/foreground';
import { maskSize, type MaskImage } from '../src/calc/mask';
import { wallSize, wallToWorld, type RoomWall } from '../src/calc/roomGeometry';
import { defaultProject } from '../src/model/defaults';
import type { PhotoStore } from '../src/model/photoStore';
import type { Project } from '../src/model/types';
import type { Store } from '../src/ui/projectList';
import { lookCamera, projectLines, TRUTH_ROOM } from './helpers/roomCamera';

const W = 320, H = 240;
const truthCam = lookCamera([80, 62, 110], [20, 48, 25], 0.03, 125, W, H);

function roomProject(calibrated = true): Project {
  const p = defaultProject('room');
  p.room = {
    photo: { key: 'photo-1', width: W, height: H }, ...TRUTH_ROOM, focal35: null,
    lines: calibrated ? projectLines(truthCam) : {}, mask: null,
  };
  return p;
}

/** Wall depth (camera z) through a pixel, or NaN off the walls. */
function wallZ(cam: RoomCamera, x: number, y: number): number {
  let best = NaN;
  for (const wall of ['left', 'right'] as RoomWall[]) {
    const h = pixelToWall(cam, { x, y }, wall, TRUTH_ROOM);
    if (!h) continue;
    const s = wallSize(wall, TRUTH_ROOM);
    if (h.x < 0 || h.x > s.width || h.y < 0 || h.y > s.height) continue;
    const p = wallToWorld(wall, h.x, h.y, TRUTH_ROOM), r = cam.rotation, c = cam.position;
    const z = r[6] * (p[0] - c[0]) + r[7] * (p[1] - c[1]) + r[8] * (p[2] - c[2]);
    if (z > 0 && (Number.isNaN(best) || z < best)) best = z;
  }
  return best;
}

/** Synthetic model output: the walls, with a "table" 40" in front of them. */
function synthDepth(cam: RoomCamera): DepthMap {
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const z = wallZ(cam, x + 0.5, y + 0.5);
    const table = x >= 0.3 * W && x < 0.6 * W && y >= 0.6 * H && y < 0.85 * H;
    data[y * W + x] = Number.isNaN(z) ? 0.2 : 3000 / (table ? z - 40 : z) + 0.2;
  }
  return { width: W, height: H, data };
}

function memoryPhotos(): PhotoStore & { blobs: Map<string, Blob> } {
  const blobs = new Map<string, Blob>([['photo-1', new Blob([new Uint8Array([1])], { type: 'image/jpeg' })]]);
  let n = 0;
  return {
    blobs,
    async put(b) { const k = `k${++n}`; blobs.set(k, b); return k; },
    async get(k) { return blobs.get(k) ?? null; },
    async remove(k) { blobs.delete(k); },
    async keys() { return [...blobs.keys()]; },
  };
}

/** Identity-ish PNG codec: remembers which mask each blob stands for. */
function codec() {
  const masks = new Map<Blob, MaskImage>();
  return {
    toPng: vi.fn(async (m: MaskImage) => { const b = new Blob([new Uint8Array(m.data)], { type: 'image/png' }); masks.set(b, m); return b; }),
    fromPng: vi.fn(async (b: Blob) => { const m = masks.get(b); if (!m) throw new Error('not a PNG'); return m; }),
  };
}

const link = (line: HTMLElement, text: string) => [...line.querySelectorAll('button')].find((b) => b.textContent === text)!;
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };

function setup(project: Project, estimate?: (b: Blob, on?: (p: { phase: 'download'; fraction: number } | { phase: 'running' }) => void) => Promise<DepthMap>) {
  let current = project;
  const photos = memoryPhotos();
  const store = { list: () => [], load: () => null } as unknown as Store;
  const viewport = { setForeground: vi.fn() };
  const changed = vi.fn();
  const est = vi.fn(estimate ?? (async () => {
    const s = solveProjectRoom(current.room!);
    if (!s.ok) throw new Error('unsolved');
    return synthDepth(s.camera);
  }));
  const c = codec();
  const photo = vi.fn(async () => { const cv = document.createElement('canvas'); cv.width = W; cv.height = H; return cv; });
  const error = vi.fn();
  const fg = createForegroundController({
    project: () => current, photos, store, viewport, changed, estimate: est, toPng: c.toPng, fromPng: c.fromPng, photo, error,
  });
  return { fg, photos, store, viewport, changed, estimate: est, codec: c, photo, error, switchTo: (p: Project) => { current = p; } };
}

describe('foreground controller', () => {
  const rejections: unknown[] = [];
  const onRejection = (e: unknown) => { rejections.push(e); };
  beforeEach(() => {
    rejections.length = 0;
    process.on('unhandledRejection', onRejection);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  afterEach(() => {
    process.off('unhandledRejection', onRejection);
    vi.restoreAllMocks();
  });

  it('detects the foreground of a calibrated room once and stores it', async () => {
    const p = roomProject();
    const t = setup(p);
    t.fg.sync();
    expect(t.fg.status().state).toBe('detecting');
    await flush();
    expect(t.fg.status()).toEqual({ state: 'ready' });
    const key = p.room!.mask;
    expect(key).toBeTruthy();
    expect(t.photos.blobs.has(key!)).toBe(true);
    expect(t.changed).toHaveBeenCalledTimes(1);
    const shown = t.viewport.setForeground.mock.calls.at(-1)?.[0];
    expect(shown?.key).toBe(key);
    expect(shown?.canvas).toBeInstanceOf(HTMLCanvasElement);
    const stored = t.codec.toPng.mock.calls[0][0];
    expect({ width: stored.width, height: stored.height }).toEqual(maskSize(p.room!.photo));
    expect(stored.data.some((v) => v === 255)).toBe(true);

    t.fg.sync();
    await flush();
    expect(t.estimate).toHaveBeenCalledTimes(1);
    expect(rejections).toEqual([]);
  });

  it('reports download progress while detecting', async () => {
    let finish!: (d: DepthMap) => void;
    const p = roomProject();
    const t = setup(p, (_b, on) => { on?.({ phase: 'download', fraction: 0.42 }); return new Promise((r) => { finish = r; }); });
    t.fg.sync();
    await flush();
    expect(t.fg.status()).toEqual({ state: 'detecting', fraction: 0.42 });
    const line = t.fg.line();
    expect(line.textContent).toBe('Finding the foreground… 42%');
    const s = solveProjectRoom(p.room!);
    if (s.ok) finish(synthDepth(s.camera));
    await flush();
    expect(t.fg.line().textContent).toBe('Foreground: detected · Edit…');
  });

  it('never estimates for an uncalibrated room, and clears the overlay', async () => {
    const t = setup(roomProject(false));
    t.fg.sync();
    await flush();
    expect(t.estimate).not.toHaveBeenCalled();
    expect(t.viewport.setForeground).toHaveBeenLastCalledWith(null);
  });

  it('a failed model download shows the message, offers Try again, and throws nothing', async () => {
    const p = roomProject();
    const t = setup(p, async () => { throw new Error("Couldn't download the foreground model."); });
    t.fg.sync();
    await flush();
    expect(t.fg.status()).toEqual({ state: 'failed', message: "Couldn't download the foreground model." });
    expect(p.room!.mask).toBeNull();
    expect(t.changed).not.toHaveBeenCalled();
    t.fg.sync();
    await flush();
    expect(t.estimate).toHaveBeenCalledTimes(1); // no automatic retry

    const line = t.fg.line();
    document.body.append(line);
    const retry = [...line.querySelectorAll('button')].find((b) => b.textContent === 'Try again');
    expect(retry).toBeTruthy();
    retry!.click();
    await flush();
    expect(t.estimate).toHaveBeenCalledTimes(2);
    expect(rejections).toEqual([]);
    document.body.replaceChildren();
  });

  it('a fit that fails gives a failed status with its reason', async () => {
    const p = roomProject();
    const t = setup(p, async () => ({ width: 4, height: 4, data: new Float32Array(16).fill(1) }));
    t.fg.sync();
    await flush();
    expect(t.fg.status().state).toBe('failed');
    expect(p.room!.mask).toBeNull();
    expect(rejections).toEqual([]);
  });

  it('drops the result when the project switches during detection', async () => {
    let finish!: (d: DepthMap) => void;
    const first = roomProject();
    const t = setup(first, () => new Promise((r) => { finish = r; }));
    t.fg.sync();
    await flush();
    const s = solveProjectRoom(first.room!);
    t.switchTo(defaultProject('wall'));
    t.fg.sync();
    if (s.ok) finish(synthDepth(s.camera));
    await flush();
    expect(first.room!.mask).toBeNull();
    expect(t.changed).not.toHaveBeenCalled();
    expect(t.viewport.setForeground).toHaveBeenLastCalledWith(null);
  });

  it('loads a stored mask and shows it without detecting', async () => {
    const p = roomProject();
    const t = setup(p);
    t.fg.sync();
    await flush();
    const key = p.room!.mask!;
    // a fresh session: the same project and stores, a new controller
    const fresh = createForegroundController({
      project: () => p, photos: t.photos, store: { list: () => [] } as unknown as Store, viewport: t.viewport,
      changed: vi.fn(), estimate: t.estimate, toPng: t.codec.toPng, fromPng: t.codec.fromPng,
    });
    t.viewport.setForeground.mockClear();
    fresh.sync();
    await flush();
    expect(t.estimate).toHaveBeenCalledTimes(1);
    expect(t.viewport.setForeground.mock.calls.at(-1)?.[0]?.key).toBe(key);
    expect(fresh.status()).toEqual({ state: 'ready' });
  });

  it('treats an unreadable or wrong-size stored mask as none, keeping the key', async () => {
    const p = roomProject();
    p.room!.mask = 'photo-1'; // the photo's bytes, not a mask
    const t = setup(p);
    t.fg.sync();
    await flush();
    expect(t.estimate).not.toHaveBeenCalled();
    expect(t.viewport.setForeground).toHaveBeenLastCalledWith(null);
    expect(t.fg.status()).toEqual({ state: 'none' });
    expect(t.fg.line().textContent).toBe('Foreground: none found · Edit…');
    expect(p.room!.mask).toBe('photo-1');

    const q = roomProject();
    const u = setup(q);
    const small = new Blob([new Uint8Array(4)], { type: 'image/png' });
    u.codec.fromPng.mockImplementation(async () => ({ width: 2, height: 2, data: new Uint8Array(4) }));
    q.room!.mask = await u.photos.put(small);
    u.fg.sync();
    await flush();
    expect(u.viewport.setForeground).toHaveBeenLastCalledWith(null);
    expect(u.fg.status()).toEqual({ state: 'none' });
    expect(rejections).toEqual([]);
  });

  /** Moves one calibration line a little: still solvable, a different camera. */
  function nudge(p: Project, dx: number): void {
    const seg = p.room!.lines.rightFloor!;
    p.room!.lines.rightFloor = [{ x: seg[0].x + dx, y: seg[0].y }, seg[1]];
  }

  /** Runs the debounce with fake timers, then lets the async store finish on real ones. */
  async function settle(t: ReturnType<typeof setup>, steps: (() => void)[], ms: number): Promise<void> {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      for (const step of steps) { step(); t.fg.sync(); vi.advanceTimersByTime(ms); }
    } finally { vi.useRealTimers(); }
    await flush();
  }

  it('refits an auto-detected mask once, after calibration settles', async () => {
    const p = roomProject();
    const t = setup(p);
    t.fg.sync();
    await flush();
    const old = p.room!.mask!;
    expect(t.codec.toPng).toHaveBeenCalledTimes(1);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    nudge(p, 1); t.fg.sync(); vi.advanceTimersByTime(REFIT_MS / 2);
    nudge(p, 1); t.fg.sync(); vi.advanceTimersByTime(REFIT_MS - 1);
    expect(t.codec.toPng).toHaveBeenCalledTimes(1); // still debouncing
    t.fg.sync(); vi.advanceTimersByTime(1);
    vi.useRealTimers();
    await flush();

    expect(t.estimate).toHaveBeenCalledTimes(1); // refit from the cached depth map
    expect(t.codec.toPng).toHaveBeenCalledTimes(2);
    const key = p.room!.mask!;
    expect(key).not.toBe(old);
    expect(t.photos.blobs.has(key)).toBe(true);
    expect(t.photos.blobs.has(old)).toBe(false); // pruned
    expect(t.changed).toHaveBeenCalledTimes(2);
    expect(t.viewport.setForeground.mock.calls.at(-1)?.[0]?.key).toBe(key);

    await settle(t, [() => {}], REFIT_MS * 2); // same camera: nothing more
    expect(t.codec.toPng).toHaveBeenCalledTimes(2);
    expect(rejections).toEqual([]);
  });

  it("doesn't refit a mask that isn't this session's auto fit", async () => {
    const p = roomProject();
    const t = setup(p);
    t.fg.sync();
    await flush();
    const own = { ...t.codec.toPng.mock.calls[0][0] };
    p.room!.mask = await t.photos.put(await t.codec.toPng(own)); // e.g. saved from the brush editor
    const mine = p.room!.mask;
    await settle(t, [() => nudge(p, 2)], REFIT_MS * 2);
    expect(p.room!.mask).toBe(mine);
    expect(t.codec.toPng).toHaveBeenCalledTimes(2); // only the two above
  });

  it("doesn't refit without a cached depth map (a new session)", async () => {
    const p = roomProject();
    const t = setup(p);
    t.fg.sync();
    await flush();
    const key = p.room!.mask;
    const fresh = createForegroundController({
      project: () => p, photos: t.photos, store: { list: () => [] } as unknown as Store, viewport: t.viewport,
      changed: vi.fn(), estimate: t.estimate, toPng: t.codec.toPng, fromPng: t.codec.fromPng,
    });
    fresh.sync();
    await flush();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    nudge(p, 2); fresh.sync(); vi.advanceTimersByTime(REFIT_MS * 2);
    vi.useRealTimers();
    await flush();
    expect(p.room!.mask).toBe(key);
    expect(t.estimate).toHaveBeenCalledTimes(1);
    expect(t.codec.toPng).toHaveBeenCalledTimes(1);
  });

  it('Detect again during the automatic run waits for it instead of starting a second model run', async () => {
    let finish!: (d: DepthMap) => void;
    const p = roomProject();
    const t = setup(p, () => new Promise((r) => { finish = r; }));
    t.fg.sync();
    await flush();
    t.fg.edit();
    await flush();
    const again = [...document.querySelectorAll('button')].find(b => b.textContent === 'Detect again');
    expect(again).toBeDefined();
    again!.click();
    await flush();
    const s = solveProjectRoom(p.room!);
    if (s.ok) finish(synthDepth(s.camera));
    await flush();
    expect(t.estimate).toHaveBeenCalledTimes(1);
    document.querySelectorAll<HTMLButtonElement>('button').forEach(b => { if (b.textContent === 'Cancel') b.click(); });
    expect(rejections).toEqual([]);
  });

  it('restarts a run dropped by a project switch when the project is reopened', async () => {
    let finish!: (d: DepthMap) => void;
    const first = roomProject();
    const t = setup(first, () => new Promise((r) => { finish = r; }));
    t.fg.sync();
    await flush();
    t.switchTo(defaultProject('wall'));
    t.fg.sync();
    const reopened = structuredClone(first); // loaded from the store: a new object, same photo
    t.switchTo(reopened);
    t.fg.sync();
    expect(t.fg.line().textContent).toBe('Finding the foreground…');
    const s = solveProjectRoom(first.room!);
    if (s.ok) finish(synthDepth(s.camera));
    await flush();
    expect(first.room!.mask).toBeNull();
    expect(reopened.room!.mask).toBeTruthy();
    expect(t.fg.line().textContent).toBe('Foreground: detected · Edit…');
    expect(t.estimate).toHaveBeenCalledTimes(1); // reused the depth map
    expect(rejections).toEqual([]);
  });

  it('reads as in progress, not detected, while a stored mask loads', async () => {
    const p = roomProject();
    const t = setup(p);
    p.room!.mask = 'pending';
    let give!: (b: Blob | null) => void;
    t.photos.get = (k) => (k === 'pending' ? new Promise((r) => { give = r; }) : Promise.resolve(t.photos.blobs.get(k) ?? null));
    t.fg.sync();
    expect(t.fg.status()).toEqual({ state: 'detecting' });
    give(null);
    await flush();
    expect(t.fg.status()).toEqual({ state: 'none' });
  });

  /** Lines from a quite different camera: they solve, but the truth depth map doesn't fit them. */
  const wrongLines = () => projectLines(lookCamera([60, 50, 130], [25, 45, 20], 0, 125, W, H));

  /** Holds the next photos.put until `release()`. */
  function gatePut(t: ReturnType<typeof setup>): { release: () => void } {
    const put = t.photos.put.bind(t.photos);
    let release = () => {};
    t.photos.put = (b) => new Promise((r) => { release = () => r(put(b)); });
    return { release: () => release() };
  }

  async function detected() {
    const p = roomProject();
    const t = setup(p);
    t.fg.sync();
    await flush();
    return { p, t, old: p.room!.mask! };
  }

  it('a refit that fails keeps the old mask but says it failed, with Try again', async () => {
    const { p, t, old } = await detected();
    await settle(t, [() => { p.room!.lines = wrongLines(); }], REFIT_MS);
    expect(p.room!.mask).toBe(old);
    expect(t.viewport.setForeground.mock.calls.at(-1)?.[0]?.key).toBe(old);
    expect(t.fg.status()).toEqual({ state: 'failed', message: "The depth model's result doesn't match the walls." });
    const line = t.fg.line();
    expect([...line.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Try again', 'Paint by hand…']);
    expect(t.codec.toPng).toHaveBeenCalledTimes(1);

    // the camera that failed isn't retried, but a corrected one is
    await settle(t, [() => {}], REFIT_MS * 2);
    expect(t.fg.status().state).toBe('failed');
    await settle(t, [() => { p.room!.lines = projectLines(truthCam); nudge(p, 1); }], REFIT_MS);
    expect(t.fg.status()).toEqual({ state: 'ready' });
    expect(p.room!.mask).not.toBe(old);
    expect(rejections).toEqual([]);
  });

  it('drops a refit when the project switches while it is being stored', async () => {
    const { p, t, old } = await detected();
    const gate = gatePut(t);
    await settle(t, [() => nudge(p, 1)], REFIT_MS);
    expect(t.codec.toPng).toHaveBeenCalledTimes(2); // the refit ran and is storing
    t.switchTo(defaultProject('wall'));
    t.fg.sync();
    gate.release();
    await flush();
    expect(p.room!.mask).toBe(old);
    expect(t.changed).toHaveBeenCalledTimes(1);
  });

  it("drops a refit when the room's mask changed while it was being stored", async () => {
    const { p, t } = await detected();
    const gate = gatePut(t);
    await settle(t, [() => nudge(p, 1)], REFIT_MS);
    expect(t.codec.toPng).toHaveBeenCalledTimes(2); // the refit ran and is storing
    p.room!.mask = 'saved-by-brush';
    gate.release();
    await flush();
    expect(p.room!.mask).toBe('saved-by-brush');
    expect(t.changed).toHaveBeenCalledTimes(1);
  });

  it('retries a first detection whose fit failed when the lines change, from the cached depth', async () => {
    const p = roomProject();
    p.room!.lines = wrongLines();
    const t = setup(p, async () => synthDepth(truthCam));
    t.fg.sync();
    await flush();
    expect(t.fg.status().state).toBe('failed');
    expect(p.room!.mask).toBeNull();
    await settle(t, [() => { p.room!.lines = projectLines(truthCam); }], REFIT_MS);
    expect(t.estimate).toHaveBeenCalledTimes(1);
    expect(p.room!.mask).toBeTruthy();
    expect(t.fg.status()).toEqual({ state: 'ready' });
  });

  it('saveEdited stores a hand-made mask that is never refitted', async () => {
    const { p, t, old } = await detected();
    const mine = { ...t.codec.toPng.mock.calls[0][0] };
    await t.fg.saveEdited(mine);
    await flush();
    const key = p.room!.mask!;
    expect(key).not.toBe(old);
    expect(t.photos.blobs.has(old)).toBe(false);
    expect(t.viewport.setForeground.mock.calls.at(-1)?.[0]?.key).toBe(key);
    await settle(t, [() => nudge(p, 1)], REFIT_MS * 2);
    expect(p.room!.mask).toBe(key);
  });

  it('replacing a mask deletes only the mask it replaced, and only when nothing uses it', async () => {
    const { p, t, old } = await detected();
    t.photos.blobs.set('orphan', new Blob([new Uint8Array([2])])); // e.g. a photo being picked right now
    await t.fg.saveEdited({ ...t.codec.toPng.mock.calls[0][0] });
    const mine = p.room!.mask!;
    expect(t.photos.blobs.has(old)).toBe(false);
    expect(t.photos.blobs.has('orphan')).toBe(true); // no global prune
    expect([...t.photos.blobs.keys()].sort()).toEqual(['orphan', 'photo-1', mine].sort());

    // A saved project (e.g. a duplicate) still uses the mask: it stays.
    const dup = structuredClone(p);
    t.store.list = () => [{ id: dup.id }] as ReturnType<Store['list']>;
    t.store.load = () => dup;
    await t.fg.saveEdited({ ...t.codec.toPng.mock.calls[0][0] });
    expect(p.room!.mask).not.toBe(mine);
    expect(t.photos.blobs.has(mine)).toBe(true);
  });

  it("doesn't detect for a room kept in another mode", async () => {
    const p = roomProject();
    p.mode = 'wall';
    const t = setup(p);
    t.fg.sync();
    await flush();
    expect(t.estimate).not.toHaveBeenCalled();
    expect(p.room!.mask).toBeNull();
    p.mode = 'room';
    t.fg.sync();
    await flush();
    expect(t.estimate).toHaveBeenCalledTimes(1);
    expect(p.room!.mask).toBeTruthy();
  });

  it("Try again after a failed refit estimates again when the cached depth map is another photo's", async () => {
    const p = roomProject();
    const t = setup(p, async () => synthDepth(truthCam));
    t.fg.sync();
    await flush();
    const old = p.room!.mask!;
    await settle(t, [() => { p.room!.lines = wrongLines(); }], REFIT_MS);
    expect(t.fg.status().state).toBe('failed');

    // Another photo's detection, which doesn't fit, replaces the cached depth map.
    const other = roomProject();
    other.room!.photo.key = 'photo-2';
    other.room!.lines = wrongLines();
    t.photos.blobs.set('photo-2', new Blob([new Uint8Array([3])], { type: 'image/jpeg' }));
    t.switchTo(other);
    t.fg.sync();
    await flush();
    expect(t.estimate).toHaveBeenCalledTimes(2);

    t.switchTo(p);
    p.room!.lines = projectLines(truthCam);
    nudge(p, 1); // corrected, but there is no depth map for this photo to refit from
    t.fg.sync();
    await flush();
    expect(p.room!.mask).toBe(old);
    expect(t.fg.status().state).toBe('failed');
    link(t.fg.line(), 'Try again').click();
    await flush();
    expect(t.estimate).toHaveBeenCalledTimes(3);
    expect(p.room!.mask).not.toBe(old);
    expect(t.fg.status()).toEqual({ state: 'ready' });
    expect(rejections).toEqual([]);
  });

  it('Try again after a failed refit clears the failure once the camera is back where the mask fits', async () => {
    const { p, t, old } = await detected();
    const good = p.room!.lines;
    await settle(t, [() => { p.room!.lines = wrongLines(); }], REFIT_MS);
    expect(t.fg.status().state).toBe('failed');
    p.room!.lines = good;
    t.fg.sync();
    link(t.fg.line(), 'Try again').click();
    await flush();
    expect(t.fg.status()).toEqual({ state: 'ready' });
    expect(p.room!.mask).toBe(old);
  });

  describe('brush editor', () => {
    const editorButton = (text: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('.mask-editor-overlay button')].find((b) => b.textContent === text)!;
    const overlays = () => document.querySelectorAll('.mask-editor-overlay');
    afterEach(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); // closes an editor left open
      document.body.replaceChildren();
    });

    it('Edit… opens the editor on the detected mask; an unchanged Save stores nothing and keeps it auto', async () => {
      const p = roomProject();
      const t = setup(p);
      t.fg.sync();
      await flush();
      const old = p.room!.mask!;
      link(t.fg.line(), 'Edit…').click();
      await flush();
      expect(overlays()).toHaveLength(1);
      expect(t.photo).toHaveBeenCalledWith('photo-1');
      expect(document.activeElement?.textContent).not.toBe('Save'); // Enter on open mustn't save
      editorButton('Save').click();
      await flush();
      expect(overlays()).toHaveLength(0);
      expect(t.codec.toPng).toHaveBeenCalledTimes(1);
      expect(p.room!.mask).toBe(old);
      await settle(t, [() => nudge(p, 1)], REFIT_MS * 2);
      expect(t.codec.toPng).toHaveBeenCalledTimes(2); // still refitted as an auto mask
      expect(rejections).toEqual([]);
    });

    it('Save after an edit stores it as a hand-made mask', async () => {
      const p = roomProject();
      const t = setup(p);
      t.fg.sync();
      await flush();
      const old = p.room!.mask!;
      link(t.fg.line(), 'Edit…').click();
      await flush();
      editorButton('Clear').click(); // a change only if it opened on the detected (non-empty) mask
      editorButton('Save').click();
      await flush();
      expect(overlays()).toHaveLength(0);
      const saved: MaskImage = t.codec.toPng.mock.calls[1][0];
      expect(saved.data.every((v) => v === 0)).toBe(true);
      expect(p.room!.mask).not.toBe(old);
      await settle(t, [() => nudge(p, 1)], REFIT_MS * 2);
      expect(t.codec.toPng).toHaveBeenCalledTimes(2); // never refitted
      expect(rejections).toEqual([]);
    });

    it('Paint by hand… after a failure opens on an empty mask', async () => {
      const p = roomProject();
      const t = setup(p, async () => { throw new Error("Couldn't download the foreground model."); });
      t.fg.sync();
      await flush();
      link(t.fg.line(), 'Paint by hand…').click();
      await flush();
      editorButton('Clear').click();
      editorButton('Save').click(); // still empty, as it opened: nothing to store
      await flush();
      expect(overlays()).toHaveLength(0);
      expect(t.codec.toPng).not.toHaveBeenCalled();
      expect(p.room!.mask).toBeNull();
      expect(t.fg.status().state).toBe('failed');
    });

    it('Detect again estimates and fits again, whatever was tried this session', async () => {
      const p = roomProject();
      let fail = true;
      const t = setup(p, async () => {
        if (fail) throw new Error('offline');
        const s = solveProjectRoom(p.room!);
        if (!s.ok) throw new Error('unsolved');
        return synthDepth(s.camera);
      });
      t.fg.sync();
      await flush();
      fail = false;
      link(t.fg.line(), 'Paint by hand…').click();
      await flush();
      editorButton('Detect again').click(); // no edits yet: no confirm
      await flush();
      expect(t.estimate).toHaveBeenCalledTimes(2);
      editorButton('Save').click();
      await flush();
      const saved: MaskImage = t.codec.toPng.mock.calls[0][0];
      expect(saved.data.some((v) => v === 255)).toBe(true);
      expect(t.fg.status()).toEqual({ state: 'ready' });
      expect(rejections).toEqual([]);
    });

    it('a failed save keeps the editor open and says why', async () => {
      const p = roomProject();
      const t = setup(p);
      t.fg.sync();
      await flush();
      const old = p.room!.mask;
      vi.spyOn(t.photos, 'put').mockRejectedValueOnce(new Error('The browser storage is full.'));
      link(t.fg.line(), 'Edit…').click();
      await flush();
      editorButton('Clear').click();
      editorButton('Save').click();
      await flush();
      expect(overlays()).toHaveLength(1);
      expect(document.querySelector('.mask-status')!.textContent).toBe('The browser storage is full.');
      expect(p.room!.mask).toBe(old);
      expect(rejections).toEqual([]);
    });

    it("reports a photo that can't be loaded", async () => {
      const p = roomProject();
      const t = setup(p);
      t.fg.sync();
      await flush();
      t.photo.mockRejectedValueOnce(new Error("The room photo isn't stored in this browser any more."));
      link(t.fg.line(), 'Edit…').click();
      await flush();
      expect(overlays()).toHaveLength(0);
      expect(t.error).toHaveBeenCalledWith("The room photo isn't stored in this browser any more.");
    });
  });
});
