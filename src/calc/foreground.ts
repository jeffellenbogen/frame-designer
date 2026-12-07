import { pixelRayDirection, type RoomCamera } from './calibration';
import { emptyMask, maskSize, type MaskImage } from './mask';
import { wallSize, type RoomDims, type RoomWall, type Vec3 } from './roomGeometry';

/** Relative inverse depth (larger = closer), as Depth Anything outputs, covering the whole photo. */
export interface DepthMap { width: number; height: number; data: Float32Array }

/** How far (inches) in front of the wall a pixel must be to count as foreground. */
export const FOREGROUND_MARGIN = 6;

export type ForegroundResult =
  | {
      ok: true; mask: MaskImage; a: number; b: number;
      /**
       * Diagnostic only, not a quality gate: the share of samples near the final fit. It mostly
       * tracks how much of the wall is clear, so a cluttered room scores low even when the fit is good.
       */
      inlierShare: number;
    }
  | { ok: false; reason: string };

const WALLS: RoomWall[] = ['right', 'left'];
const ray: Vec3 = [0, 0, 0];
/** Which wall (index into WALLS) the last successful wallDepthAt hit. */
let hitWall = 0;

/**
 * Camera-space depth of the nearest wall point seen through photo pixel (px, py),
 * or NaN when the ray hits neither wall inside its extent. The ray is
 * R^T * (dx, dy, 1), so the hit distance t along it equals the camera-space z.
 */
function wallDepthAt(cam: RoomCamera, room: RoomDims, px: number, py: number): number {
  const d = ray;
  pixelRayDirection(cam, px, py, d);
  const c = cam.position;
  let best = NaN;
  for (const wall of WALLS) {
    const ax = wall === 'right' ? 2 : 0; // right wall: plane z = 0, left wall: plane x = 0
    if (Math.abs(d[ax]) < 1e-12) continue;
    const t = -c[ax] / d[ax];
    if (!(t > 0) || (best <= t)) continue;
    const y = c[1] + d[1] * t;
    const along = wall === 'right' ? c[0] + d[0] * t : room.leftWidth - (c[2] + d[2] * t);
    const size = wallSize(wall, room);
    if (along < 0 || along > size.width || y < 0 || y > size.height) continue;
    best = t; hitWall = WALLS.indexOf(wall);
  }
  return best;
}

function sampleBilinear(depth: DepthMap, u: number, v: number): number {
  const x = Math.min(Math.max(u * depth.width - 0.5, 0), depth.width - 1);
  const y = Math.min(Math.max(v * depth.height - 0.5, 0), depth.height - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, depth.width - 1), y1 = Math.min(y0 + 1, depth.height - 1);
  const fx = x - x0, fy = y - y0, w = depth.width, d = depth.data;
  return (d[y0 * w + x0] * (1 - fx) + d[y0 * w + x1] * fx) * (1 - fy)
    + (d[y1 * w + x0] * (1 - fx) + d[y1 * w + x1] * fx) * fy;
}

function lineFit(xs: number[], ys: number[], idx: number[]): { a: number; b: number } | null {
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const i of idx) { sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; }
  const n = idx.length, den = n * sxx - sx * sx;
  if (!(Math.abs(den) > 1e-12)) return null;
  const a = (n * sxy - sx * sy) / den;
  return { a, b: (sy - a * sx) / n };
}

/**
 * Fits the model's relative inverse depth to the known wall depth (m ~ a/Z + b)
 * and marks wall pixels that are clearly in front of the wall as foreground.
 */
export function fitForeground(
  depth: DepthMap, cam: RoomCamera, room: RoomDims,
  photo: { width: number; height: number }, margin = FOREGROUND_MARGIN,
): ForegroundResult {
  const size = maskSize(photo);
  const sx = photo.width / size.width, sy = photo.height / size.height;
  const step = Math.max(1, Math.round(size.width / 160));

  const invZ: number[] = [], model: number[] = [], wallOf: number[] = [];
  for (let y = 0; y < size.height; y += step) {
    for (let x = 0; x < size.width; x += step) {
      const px = (x + 0.5) * sx, py = (y + 0.5) * sy;
      const z = wallDepthAt(cam, room, px, py);
      if (Number.isNaN(z)) continue;
      invZ.push(1 / z); wallOf.push(hitWall);
      model.push(sampleBilinear(depth, px / photo.width, py / photo.height));
    }
  }
  const noWalls = { ok: false as const, reason: 'Not enough of the walls is visible to detect the foreground.' };
  const mismatch = { ok: false as const, reason: "The depth model's result doesn't match the walls." };
  if (invZ.length < 50) return noWalls;

  const n = invZ.length;
  const signed = (f: { a: number; b: number }) => model.map((m, i) => m - (f.a * invZ[i] + f.b));
  // Ranks [lo, hi) of the signed residuals, lowest first.
  const band = (res: number[], lo: number, hi: number) =>
    res.map((_, i) => i).sort((p, q) => res[p] - res[q]).slice(lo, Math.max(lo + 2, hi));

  // Occluders are always closer, so their residual is positive and the wall is the
  // lower envelope: trim the positive side hard. From pass 3 on, the most negative 10% is
  // dropped too, since samples that see beyond the wall (openings, or a slightly off camera
  // at the wall edges) would otherwise capture the fit.
  let idx = invZ.map((_, i) => i);
  let fit = lineFit(invZ, model, idx);
  // The kept share shrinks each pass so that, with most of the wall hidden, the
  // line settles onto the clear wall (the final pass below re-admits all of it).
  const DROP_LOW = 0.1;
  const KEEP = [0.5, 0.4, 0.3, 0.25, 0.2, 0.2, 0.2, 0.2];
  for (let iter = 0; fit && iter < KEEP.length; iter++) {
    // The negative drop starts at pass 3: the first passes must settle on the clear wall
    // (a wall clear only near its top would otherwise lose its far anchors).
    idx = band(signed(fit), iter < 2 ? 0 : Math.floor(n * DROP_LOW), Math.floor(n * KEEP[iter]));
    fit = lineFit(invZ, model, idx) ?? fit;
  }
  if (!fit || !(fit.a > 0)) return mismatch;
  // A fit whose slope explains none of the data's spread (e.g. a flat map) is no fit.
  const span = Math.max(...invZ) - Math.min(...invZ);
  const mRange = Math.max(...model) - Math.min(...model);
  if (!(fit.a * span > 1e-3 * mRange) || !(mRange > 0)) return mismatch;

  // Symmetric re-centring: keep what lies within 3 robust sigmas (1.4826 x median |res|
  // of the current set), refit; repeat, each pass re-estimating spread from its own inliers.
  const floor = 1e-4 * mRange;
  let kept = idx;
  for (let pass = 0; pass < 3; pass++) {
    const all = signed(fit);
    const abs = kept.map((i) => Math.abs(all[i])).sort((p, q) => p - q);
    const limit = Math.max(3 * 1.4826 * abs[Math.floor(abs.length / 2)], floor);
    const next = all.map((r, i) => (Math.abs(r) <= limit ? i : -1)).filter((i) => i >= 0);
    if (next.length < 2) break;
    kept = next;
    fit = lineFit(invZ, model, kept) ?? fit;
  }
  if (!(fit.a > 0)) return mismatch;
  const { a, b } = fit;
  const res = signed(fit).map(Math.abs);
  const rms = Math.sqrt(kept.reduce((s, i) => s + res[i] * res[i], 0) / Math.max(1, kept.length));
  let inliers = 0;
  for (const r of res) if (r <= Math.max(2 * rms, floor)) inliers++;
  const inlierShare = inliers / n;

  // A calibration error gives each wall the same slope but its own intercept. The shared fit
  // follows the lower envelope; raise each wall's intercept to its own (never lower it, so
  // openings cannot move it) using the residual rank band [10%, 20%) of that wall.
  const allRes = signed(fit), lift = WALLS.map(() => 0);
  WALLS.forEach((_, w) => {
    const r = allRes.filter((_r, i) => wallOf[i] === w).sort((p, q) => p - q);
    if (r.length < 50) return;
    const rb = r.slice(Math.floor(r.length * 0.1), Math.floor(r.length * 0.2));
    lift[w] = Math.max(0, rb[Math.floor(rb.length / 2)]);
  });

  const mask = emptyMask(size);
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const px = (x + 0.5) * sx, py = (y + 0.5) * sy;
      const z = wallDepthAt(cam, room, px, py);
      if (Number.isNaN(z)) continue;
      const m = sampleBilinear(depth, px / photo.width, py / photo.height);
      const bw = b + lift[hitWall];
      const zEst = m - bw <= 0 ? Infinity : a / (m - bw);
      if (zEst < z - margin) mask.data[y * size.width + x] = 255;
    }
  }
  return { ok: true, mask, a, b, inlierShare };
}
