import type { FrameSpec, Pt, RoomLineId, RoomSetup, Segment } from './types';
import { cleanTyped } from './typed';

export const ROOM_LINE_IDS: RoomLineId[] = ['leftCeiling', 'leftFloor', 'rightCeiling', 'rightFloor'];

export function defaultRoom(
  photo: RoomSetup['photo'],
  focal35: number | null,
  wall: { width: number; height: number },
): RoomSetup {
  return { photo, wallHeight: wall.height, leftWidth: wall.width, rightWidth: wall.width, focal35, lines: {}, mask: null };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const pos = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function sanitizePt(v: unknown): Pt | null {
  return isObj(v) && fin(v.x) && fin(v.y) ? { x: v.x, y: v.y } : null;
}

function sanitizeSegment(v: unknown): Segment | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const a = sanitizePt(v[0]);
  const b = sanitizePt(v[1]);
  return a && b ? [a, b] : null;
}

/** Returns a clean room, or null when the photo or wall dimensions are unusable. */
export function sanitizeRoom(raw: unknown): RoomSetup | null {
  if (!isObj(raw) || !isObj(raw.photo)) return null;
  const { key, width, height } = raw.photo;
  if (typeof key !== 'string' || key === '' || !pos(width) || !pos(height)) return null;
  if (!pos(raw.wallHeight) || !pos(raw.leftWidth) || !pos(raw.rightWidth)) return null;
  const lines: RoomSetup['lines'] = {};
  if (isObj(raw.lines)) {
    for (const id of ROOM_LINE_IDS) {
      const seg = sanitizeSegment(raw.lines[id]);
      if (seg) lines[id] = seg;
    }
  }
  return {
    photo: { key, width, height },
    wallHeight: raw.wallHeight,
    leftWidth: raw.leftWidth,
    rightWidth: raw.rightWidth,
    focal35: pos(raw.focal35) ? raw.focal35 : null,
    lines,
    mask: typeof raw.mask === 'string' && raw.mask !== '' ? raw.mask : null,
    ...(cleanTyped(raw.typed) ? { typed: cleanTyped(raw.typed) } : {}),
  };
}

/** The room has two walls; 'main' frames hang on the right one. */
export function roomWallOf(spec: FrameSpec): 'left' | 'right' {
  return spec.placement.wall === 'left' ? 'left' : 'right';
}
