import { describe, it, expect } from 'vitest';
import { pickDragWall, wallSize, type RoomDims, type Vec3 } from '../../src/calc/roomGeometry';
import { clampPlacement } from '../../src/scene/placement';

const room: RoomDims = { wallHeight: 96, leftWidth: 144, rightWidth: 94 };
const cam: Vec3 = [60, 50, 60];
const dirTo = (t: Vec3): Vec3 => [t[0] - cam[0], t[1] - cam[1], t[2] - cam[2]];

describe('pickDragWall', () => {
  it('hits the left wall', () => {
    const h = pickDragWall(cam, dirTo([0, 50, 30]), room, ['left', 'right'])!;
    expect(h.wall).toBe('left');
    expect(h.x).toBeCloseTo(114);
    expect(h.y).toBeCloseTo(50);
  });
  it('hits the right wall', () => {
    const h = pickDragWall(cam, dirTo([30, 40, 0]), room, ['left', 'right'])!;
    expect(h.wall).toBe('right');
    expect(h.x).toBeCloseTo(30);
    expect(h.y).toBeCloseTo(40);
  });
  it('ignores walls that are not allowed', () => {
    expect(pickDragWall(cam, dirTo([0, 50, 30]), room, ['right'])).toBeNull();
  });
  it('returns null for a ray pointing away from both walls', () => {
    expect(pickDragWall(cam, [1, 0, 1], room, ['left', 'right'])).toBeNull();
  });
  it('returns null past the end of a wall', () => {
    expect(pickDragWall(cam, dirTo([200, 50, 0]), room, ['left', 'right'])).toBeNull();
  });
});

describe('clampPlacement against the right wall', () => {
  it('centres a frame wider than the wall', () => {
    const c = clampPlacement({ x: 10, y: 50 }, { width: 120, height: 20 }, wallSize('right', room));
    expect(c.x).toBe(47);
  });
});
