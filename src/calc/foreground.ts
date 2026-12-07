import type { RoomCamera } from './calibration';
import { emptyMask, maskSize, type MaskImage } from './mask';
import { wallSize, type RoomDims, type RoomWall } from './roomGeometry';

/** Relative inverse depth (larger = closer), as Depth Anything outputs, covering the whole photo. */
export interface DepthMap { width: number; height: number; data: Float32Array }

/** How far (inches) in front of the wall a pixel must be to count as foreground. */
export const FOREGROUND_MARGIN = 6;

export type ForegroundResult =
  | { ok: true; mask: MaskImage; a: number; b: number; inlierShare: number }
  | { ok: false; reason: string };

const WALLS: RoomWall[] = ['right', 'left'];

/**
 * Camera-space depth of the nearest wall point seen through photo pixel (px, py),
 * or NaN when the ray hits neither wall inside its extent. The ray is
 * R^T * (dx, dy, 1), so the hit distance t along it equals the camera-space z.
 */
function wallDepthAt(cam: RoomCamera, room: RoomDims, px: number, py: number): number {
  const dx = (px - cam.imageWidth / 2) / cam.focalPx, dy = (py - cam.imageHeight / 2) / cam.focalPx;
  const r = cam.rotation, c = cam.position;
  const d = [
    r[0] * dx + r[3] * dy + r[6], r[1] * dx + r[4] * dy + r[7], r[2] * dx + r[5] * dy + r[8],
  ];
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
    best = t;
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

  const invZ: number[] = [], model: number[] = [];
  for (let y = 0; y < size.height; y += step) {
    for (let x = 0; x < size.width; x += step) {
      const px = (x + 0.5) * sx, py = (y + 0.5) * sy;
      const z = wallDepthAt(cam, room, px, py);
      if (Number.isNaN(z)) continue;
      invZ.push(1 / z);
      model.push(sampleBilinear(depth, px / photo.width, py / photo.height));
    }
  }
  const noWalls = { ok: false as const, reason: 'Not enough of the walls is visible to detect the foreground.' };
  const mismatch = { ok: false as const, reason: "The depth model's result doesn't match the walls." };
  if (invZ.length < 50) return noWalls;

  let idx = invZ.map((_, i) => i);
  let fit = lineFit(invZ, model, idx);
  const residuals = (f: { a: number; b: number }) => model.map((m, i) => Math.abs(m - (f.a * invZ[i] + f.b)));
  for (let iter = 0; fit && iter < 4; iter++) {
    const res = residuals(fit);
    const keep = Math.max(2, Math.floor(invZ.length * 0.6));
    idx = res.map((_, i) => i).sort((p, q) => res[p] - res[q]).slice(0, keep);
    fit = lineFit(invZ, model, idx) ?? fit;
  }
  if (!fit || !(fit.a > 0)) return mismatch;
  const { a, b } = fit;
  // A fit whose slope explains none of the data's spread (e.g. a flat map) is no fit.
  const span = Math.max(...invZ) - Math.min(...invZ);
  const mRange = Math.max(...model) - Math.min(...model);
  if (!(a * span > 1e-3 * mRange) || !(mRange > 0)) return mismatch;

  const res = residuals(fit);
  const rms = Math.sqrt(idx.reduce((s, i) => s + res[i] * res[i], 0) / idx.length);
  let inliers = 0;
  for (const r of res) if (r <= 2 * rms) inliers++;
  const inlierShare = inliers / res.length;

  const mask = emptyMask(size);
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const px = (x + 0.5) * sx, py = (y + 0.5) * sy;
      const z = wallDepthAt(cam, room, px, py);
      if (Number.isNaN(z)) continue;
      const m = sampleBilinear(depth, px / photo.width, py / photo.height);
      const zEst = m - b <= 0 ? Infinity : a / (m - b);
      if (zEst < z - margin) mask.data[y * size.width + x] = 255;
    }
  }
  return { ok: true, mask, a, b, inlierShare };
}
