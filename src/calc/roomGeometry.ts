// Room coordinate conventions (inches). World origin is the floor corner,
// y is up, the right wall runs along +x (plane z = 0), the left wall runs
// along +z (plane x = 0). Wall coordinates are (x, y) with y the height above
// the floor; x is the distance along the wall as drawn in wallToWorld.
export type Vec3 = [number, number, number];
export type RoomWall = 'left' | 'right';
export interface RoomDims { wallHeight: number; leftWidth: number; rightWidth: number }

export function wallSize(wall: RoomWall, room: RoomDims): { width: number; height: number } {
  return { width: wall === 'left' ? room.leftWidth : room.rightWidth, height: room.wallHeight };
}

// Right wall: x runs left-to-right away from the corner. Left wall: x runs
// left-to-right as the viewer sees it, so it ends at the corner (world z = 0).
export function wallToWorld(wall: RoomWall, x: number, y: number, room: RoomDims): Vec3 {
  return wall === 'right' ? [x, y, 0] : [0, y, room.leftWidth - x];
}

export function wallFrame(wall: RoomWall, room: RoomDims): { origin: Vec3; rotationY: number } {
  return wall === 'right'
    ? { origin: [0, 0, 0], rotationY: 0 }
    : { origin: [0, 0, room.leftWidth], rotationY: Math.PI / 2 };
}

export function worldToWall(wall: RoomWall, p: Vec3, room: RoomDims): { x: number; y: number } {
  return wall === 'right' ? { x: p[0], y: p[1] } : { x: room.leftWidth - p[2], y: p[1] };
}

/** Nearest ray hit (smallest positive t) on an allowed wall plane within that wall's width; y is not limited. */
export function pickDragWall(
  origin: Vec3, dir: Vec3, room: RoomDims, allowed: RoomWall[],
): { wall: RoomWall; x: number; y: number } | null {
  const EPS = 1e-6;
  let best: { wall: RoomWall; x: number; y: number; t: number } | null = null;
  for (const wall of allowed) {
    // right wall is the plane z = 0, left wall is the plane x = 0
    const axis = wall === 'right' ? 2 : 0;
    if (Math.abs(dir[axis]) < 1e-12) continue;
    const t = -origin[axis] / dir[axis];
    if (t <= 0 || (best && t >= best.t)) continue;
    const p: Vec3 = [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
    const w = worldToWall(wall, p, room);
    if (w.x < -EPS || w.x > wallSize(wall, room).width + EPS) continue;
    best = { wall, x: w.x, y: w.y, t };
  }
  return best && { wall: best.wall, x: best.x, y: best.y };
}
