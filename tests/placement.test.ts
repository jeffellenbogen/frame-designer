import { describe, it, expect } from 'vitest';
import { clampPlacement, placementToWorld } from '../src/scene/placement';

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
