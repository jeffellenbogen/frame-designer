import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createForegroundController } from '../src/ui/foreground';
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
  const fg = createForegroundController({
    project: () => current, photos, store, viewport, changed, estimate: est, toPng: c.toPng, fromPng: c.fromPng,
  });
  return { fg, photos, viewport, changed, estimate: est, codec: c, switchTo: (p: Project) => { current = p; } };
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
    expect(t.fg.line().textContent).toBe('Foreground: detected');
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
    expect(t.fg.line().textContent).toBe('Foreground: none found');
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
});
