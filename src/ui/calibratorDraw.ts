import type { Pt, RoomLineId, RoomSetup, Segment } from '../model/types';
import { ROOM_LINE_IDS } from '../model/room';
import { wallToWorld, type RoomWall, type Vec3 } from '../calc/roomGeometry';

// ---- pure geometry for the calibration overlay ----

/** canvas = photo · scale + offset (canvas units are CSS pixels). */
export interface Fit { scale: number; ox: number; oy: number }

/** Largest scale that fits the image inside the box less `pad` on every side, centred. */
export function fitRect(imgW: number, imgH: number, boxW: number, boxH: number, pad = 16): Fit {
  const scale = Math.max(1e-6, Math.min((boxW - 2 * pad) / imgW, (boxH - 2 * pad) / imgH));
  return { scale, ox: (boxW - imgW * scale) / 2, oy: (boxH - imgH * scale) / 2 };
}

export function toCanvas(fit: Fit, p: Pt): Pt {
  return { x: p.x * fit.scale + fit.ox, y: p.y * fit.scale + fit.oy };
}

export function toPhoto(fit: Fit, p: Pt): Pt {
  return { x: (p.x - fit.ox) / fit.scale, y: (p.y - fit.oy) / fit.scale };
}

/** The endpoint nearest to `photoPt` within the radius (photo pixels), or null. */
export function hitHandle(
  lines: RoomSetup['lines'], photoPt: Pt, radiusPhotoPx: number,
): { id: RoomLineId; end: 0 | 1 } | null {
  let best: { id: RoomLineId; end: 0 | 1 } | null = null;
  let bestD = radiusPhotoPx;
  for (const id of ROOM_LINE_IDS) {
    const seg = lines[id];
    if (!seg) continue;
    for (const end of [0, 1] as const) {
      const d = Math.hypot(seg[end].x - photoPt.x, seg[end].y - photoPt.y);
      if (d <= bestD) { bestD = d; best = { id, end }; }
    }
  }
  return best;
}

/**
 * Top-left of a square loupe of `size`. It sits up and to the right of the
 * pointer, clear of it, flips to the other side near an edge, and always stays
 * inside the box.
 */
export function loupeRect(pointer: Pt, size: number, box: { width: number; height: number }): { x: number; y: number } {
  const GAP = 28;
  let x = pointer.x + GAP;
  if (x + size > box.width) x = pointer.x - GAP - size;
  let y = pointer.y - GAP - size;
  if (y < 0) y = pointer.y + GAP;
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), Math.max(0, max));
  return { x: clamp(x, box.width - size), y: clamp(y, box.height - size) };
}

/** The infinite line through the segment, clipped to the image rectangle [0,w]×[0,h]. */
export function extendToImage(seg: Segment, w: number, h: number): Segment | null {
  const [a, b] = seg;
  const dx = b.x - a.x, dy = b.y - a.y;
  if (Math.hypot(dx, dy) < 1e-9) return null;
  let t0 = -Infinity, t1 = Infinity;
  // Liang–Barsky against each pair of edges
  for (const [p, d, max] of [[a.x, dx, w], [a.y, dy, h]] as const) {
    if (Math.abs(d) < 1e-12) {
      if (p < 0 || p > max) return null;
      continue;
    }
    const ta = (0 - p) / d, tb = (max - p) / d;
    t0 = Math.max(t0, Math.min(ta, tb));
    t1 = Math.min(t1, Math.max(ta, tb));
  }
  if (!(t1 >= t0)) return null;
  return [{ x: a.x + dx * t0, y: a.y + dy * t0 }, { x: a.x + dx * t1, y: a.y + dy * t1 }];
}

/** The 7 visible edges of the two walls (the shared corner vertical once), in world inches. */
export function wallEdges(room: RoomSetup): [Vec3, Vec3][] {
  const H = room.wallHeight;
  const w = (wall: RoomWall, x: number, y: number) => wallToWorld(wall, x, y, room);
  const L = room.leftWidth, R = room.rightWidth;
  return [
    [w('right', 0, 0), w('right', 0, H)],          // corner vertical
    [w('right', 0, 0), w('right', R, 0)], [w('right', 0, H), w('right', R, H)], [w('right', R, 0), w('right', R, H)],
    [w('left', 0, 0), w('left', L, 0)], [w('left', 0, H), w('left', L, H)], [w('left', 0, 0), w('left', 0, H)],
  ];
}

// ---- canvas drawing (all coordinates in CSS pixels of the overlay canvas) ----

export const LINE_COLORS: Record<RoomLineId, string> = {
  leftCeiling: '#e8590c',
  leftFloor: '#f59f00',
  rightCeiling: '#1c7ed6',
  rightFloor: '#15aabf',
};

const HANDLE_R = 6;

/** The photo's set lines: a faint full-width extension, the segment, and round endpoint handles. */
export function drawLines(
  ctx: CanvasRenderingContext2D, fit: Fit, room: RoomSetup, selected: RoomLineId | null, handles = true,
): void {
  ctx.save();
  ctx.lineCap = 'round';
  for (const id of ROOM_LINE_IDS) {
    const seg = room.lines[id];
    if (!seg) continue;
    const color = LINE_COLORS[id];
    const ext = extendToImage(seg, room.photo.width, room.photo.height);
    if (ext) {
      ctx.globalAlpha = 0.45;
      strokeSeg(ctx, fit, ext, color, 1);
      ctx.globalAlpha = 1;
    }
    strokeSeg(ctx, fit, seg, color, id === selected ? 3 : 2);
  }
  if (handles) drawHandles(ctx, fit, room);
  ctx.restore();
}

export function drawHandles(ctx: CanvasRenderingContext2D, fit: Fit, room: RoomSetup): void {
  for (const id of ROOM_LINE_IDS) {
    const seg = room.lines[id];
    if (!seg) continue;
    for (const p of seg) {
      const c = toCanvas(fit, p);
      ctx.beginPath();
      ctx.arc(c.x, c.y, HANDLE_R, 0, Math.PI * 2);
      ctx.fillStyle = LINE_COLORS[id];
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }
  }
}

/** Wall outlines from the solved camera: a 2 px white line over a 4 px dark halo. */
export function drawOutlines(ctx: CanvasRenderingContext2D, fit: Fit, segments: Segment[]): void {
  ctx.save();
  ctx.lineCap = 'round';
  for (const s of segments) strokeSeg(ctx, fit, s, 'rgba(0,0,0,.5)', 4);
  for (const s of segments) strokeSeg(ctx, fit, s, '#fff', 2);
  ctx.restore();
}

/**
 * A round loupe at (x, y) showing the photo magnified `zoom`× relative to the
 * on-screen fit, centred on `center` (photo pixels), with the lines and a crosshair.
 */
export function drawLoupe(
  ctx: CanvasRenderingContext2D, photo: CanvasImageSource, room: RoomSetup, fit: Fit,
  center: Pt, at: { x: number; y: number }, size: number, zoom: number,
): void {
  const r = size / 2;
  const cx = at.x + r, cy = at.y + r;
  const s = fit.scale * zoom;
  const lf: Fit = { scale: s, ox: cx - center.x * s, oy: cy - center.y * s };
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#222';
  ctx.fill();
  ctx.clip();
  ctx.imageSmoothingEnabled = s < 2;
  const half = r / s;
  const sx = center.x - half, sy = center.y - half;
  ctx.drawImage(photo, sx, sy, 2 * half, 2 * half, at.x, at.y, size, size);
  drawLines(ctx, lf, room, null, false);
  // crosshair with a gap at the centre so the exact point stays visible
  ctx.lineWidth = 1;
  for (const [stroke, off] of [['rgba(0,0,0,.6)', 1], ['#fff', 0]] as const) {
    ctx.strokeStyle = stroke;
    ctx.beginPath();
    ctx.moveTo(at.x, cy + off); ctx.lineTo(cx - 6, cy + off);
    ctx.moveTo(cx + 6, cy + off); ctx.lineTo(at.x + size, cy + off);
    ctx.moveTo(cx + off, at.y); ctx.lineTo(cx + off, cy - 6);
    ctx.moveTo(cx + off, cy + 6); ctx.lineTo(cx + off, at.y + size);
    ctx.stroke();
  }
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#fff';
  ctx.shadowColor = 'rgba(0,0,0,.45)';
  ctx.shadowBlur = 8;
  ctx.stroke();
  ctx.restore();
}

function strokeSeg(ctx: CanvasRenderingContext2D, fit: Fit, seg: Segment, color: string, width: number): void {
  const a = toCanvas(fit, seg[0]), b = toCanvas(fit, seg[1]);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}
