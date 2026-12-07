import type { RoomLineId, Segment } from '../../src/model/types';
import { projectSegment, type RoomCamera } from '../../src/calc/calibration';
import type { RoomDims, Vec3 } from '../../src/calc/roomGeometry';

export const TRUTH_ROOM: RoomDims = { wallHeight: 92.5, leftWidth: 144, rightWidth: 94 };

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => { const n = Math.hypot(...a); return [a[0] / n, a[1] / n, a[2] / n]; };

export function lookCamera(pos: Vec3, target: Vec3, roll: number, focalPx: number, w: number, h: number): RoomCamera {
  const fwd = norm(sub(target, pos));
  const right = norm(cross(fwd, [0, 1, 0]));
  const down = cross(fwd, right);
  const c = Math.cos(roll), s = Math.sin(roll);
  const r2: Vec3 = [right[0] * c + down[0] * s, right[1] * c + down[1] * s, right[2] * c + down[2] * s];
  const d2: Vec3 = [down[0] * c - right[0] * s, down[1] * c - right[1] * s, down[2] * c - right[2] * s];
  return { imageWidth: w, imageHeight: h, focalPx, rotation: [...r2, ...d2, ...fwd], position: pos };
}

export const TRUTH_WORLD_LINES: Record<RoomLineId, [Vec3, Vec3]> = {
  leftCeiling: [[0, 92.5, 10], [0, 92.5, 90]],
  leftFloor: [[0, 0, 30], [0, 0, 80]],
  rightCeiling: [[8, 92.5, 0], [70, 92.5, 0]],
  rightFloor: [[20, 0, 0], [60, 0, 0]],
};

export function projectLines(
  cam: RoomCamera,
  world: Partial<Record<RoomLineId, [Vec3, Vec3]>> = TRUTH_WORLD_LINES,
): Partial<Record<RoomLineId, Segment>> {
  const out: Partial<Record<RoomLineId, Segment>> = {};
  for (const k of Object.keys(world) as RoomLineId[]) {
    const seg = projectSegment(cam, world[k]![0], world[k]![1]);
    if (seg) out[k] = seg;
  }
  return out;
}
