import { describe, it, expect } from 'vitest';
import { clampPlacement, placementToWorld, wallSizeFor } from '../src/scene/placement';
import { defaultFrame, defaultProject } from '../src/model/defaults';
import { defaultRoom } from '../src/model/room';

const outer = { width: 23.75, height: 27.75 };
const wall = { width: 120, height: 96 };

describe('clampPlacement', () => {
  it('leaves an on-wall placement alone', () => {
    expect(clampPlacement({ x: 60, y: 57 }, outer, wall)).toEqual({ x: 60, y: 57 });
  });
  it('clamps past the left edge', () => {
    expect(clampPlacement({ x: 5, y: 57 }, outer, wall).x).toBeCloseTo(11.875);
  });
  it('clamps past the top', () => {
    expect(clampPlacement({ x: 60, y: 95 }, outer, wall).y).toBeCloseTo(82.125);
  });
  it('clamps past the right edge', () => {
    expect(clampPlacement({ x: 118, y: 57 }, outer, wall).x).toBeCloseTo(108.125);
  });
  it('clamps past the bottom', () => {
    expect(clampPlacement({ x: 60, y: 2 }, outer, wall).y).toBeCloseTo(13.875);
  });
  it('centers a frame wider than the wall', () => {
    expect(clampPlacement({ x: 10, y: 57 }, { width: 130, height: 20 }, wall).x).toBe(60);
  });
});

describe('placementToWorld', () => {
  it('maps wall coords to world', () => {
    const v = placementToWorld({ x: 60, y: 57 }, wall);
    expect([v.x, v.y, v.z]).toEqual([0, 57, 0]);
  });
});

describe('wallSizeFor', () => {
  const room = { ...defaultRoom({ key: 'k', width: 400, height: 300 }, null, { width: 120, height: 96 }), wallHeight: 92.5, leftWidth: 144, rightWidth: 94 };
  const frame = (w: 'main' | 'left' | 'right') => ({ ...defaultFrame(), placement: { wall: w, x: 60, y: 57 } });
  it('uses the frame’s room wall in room mode', () => {
    const p = { ...defaultProject('room'), room };
    expect(wallSizeFor(p, frame('left'))).toEqual({ width: 144, height: 92.5 });
    expect(wallSizeFor(p, frame('main'))).toEqual({ width: 94, height: 92.5 });
  });
  it('uses project.wall in wall mode', () => {
    const p = { ...defaultProject('wall'), room };
    expect(wallSizeFor(p, frame('left'))).toEqual(p.wall);
  });
  it('uses project.wall in room mode without a room', () => {
    const p = { ...defaultProject('room'), room: null };
    expect(wallSizeFor(p, frame('left'))).toEqual(p.wall);
  });
  it('clamps to the wall it hangs on', () => {
    const p = { ...defaultProject('room'), room };
    const f = frame('right');
    expect(clampPlacement({ x: 130, y: 50 }, { width: 30, height: 20 }, wallSizeFor(p, f)).x).toBe(79);
  });
});
