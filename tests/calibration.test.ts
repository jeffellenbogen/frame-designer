import { describe, expect, it } from 'vitest';
import {
  focal35FromPx, focalPxFrom35, pixelToWall, projectPoint, projectSegment, solveRoom,
  type RoomCamera, type SolveResult,
} from '../src/calc/calibration';
import { wallSize, wallToWorld, worldToWall, type RoomWall, type Vec3 } from '../src/calc/roomGeometry';
import type { RoomLineId, Segment } from '../src/model/types';
import { lookCamera, projectLines, TRUTH_ROOM } from './helpers/roomCamera';

const W = 2560, H = 1920;
const room = TRUTH_ROOM;
const truth = lookCamera([80, 62, 110], [20, 48, 25], 0.03, 1000, W, H);
const lens = focal35FromPx(1000, W, H);
type Lines = Partial<Record<RoomLineId, Segment>>;

function solve(lines: Lines, focal35: number | null = null) {
  return solveRoom({ imageWidth: W, imageHeight: H, lines, wallHeight: room.wallHeight, focal35 });
}
function ok(r: SolveResult) {
  if (!r.ok) throw new Error('solve failed: ' + r.reason);
  return r;
}
function without(lines: Lines, k: RoomLineId): Lines {
  const c = { ...lines };
  delete c[k];
  return c;
}
function maxWallError(t: RoomCamera, est: RoomCamera): number {
  let max = 0;
  for (const wall of ['left', 'right'] as RoomWall[]) {
    const { width, height } = wallSize(wall, room);
    for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) {
      const x = (i / 10) * width, y = (j / 10) * height;
      const wp = wallToWorld(wall, x, y, room);
      const p = projectPoint(t, wp);
      if (!p || p.x < 0 || p.x > W || p.y < 0 || p.y > H) continue;
      const q = pixelToWall(est, p, wall, room);
      max = Math.max(max, q ? Math.hypot(q.x - x, q.y - y) : Infinity);
    }
  }
  return max;
}
function noisy(lines: Lines, mag: number): Lines {
  const signs = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
  let i = 0;
  const out: Lines = {};
  for (const k of Object.keys(lines) as RoomLineId[]) {
    out[k] = lines[k]!.map((p) => {
      const [sx, sy] = signs[i++ % 4];
      return { x: p.x + sx * mag, y: p.y + sy * mag };
    }) as Segment;
  }
  return out;
}
const clean = projectLines(truth);

describe('room conventions', () => {
  it('maps wall coordinates to world', () => {
    expect(wallToWorld('right', 10, 50, room)).toEqual([10, 50, 0]);
    expect(wallToWorld('left', 10, 50, room)).toEqual([0, 50, 134]);
    expect(wallSize('left', room)).toEqual({ width: 144, height: 92.5 });
  });
  it('worldToWall inverts wallToWorld', () => {
    for (const wall of ['left', 'right'] as RoomWall[]) {
      const p = worldToWall(wall, wallToWorld(wall, 12.5, 33, room), room);
      expect(p.x).toBeCloseTo(12.5, 9);
      expect(p.y).toBeCloseTo(33, 9);
    }
  });
  it('round-trips the 35mm focal length', () => {
    expect(focal35FromPx(focalPxFrom35(14, 4032, 3024), 4032, 3024)).toBeCloseTo(14, 9);
  });
});

describe('projection', () => {
  it('projects the corner top onto the ceiling-line intersection', () => {
    const p = projectPoint(truth, [0, 92.5, 0])!;
    const [a, b] = clean.leftCeiling!, [c, d] = clean.rightCeiling!;
    const det = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
    const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / det;
    expect(Math.hypot(p.x - (a.x + t * (b.x - a.x)), p.y - (a.y + t * (b.y - a.y)))).toBeLessThan(1e-6);
  });
  it('clips segments crossing behind the camera', () => {
    const cam = lookCamera([0, 0, 0], [0, 0, 10], 0, 1000, W, H);
    const seg = projectSegment(cam, [1, 0, 5], [1, 0, -5])!;
    expect(seg.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
    expect(projectSegment(cam, [1, 0, -5], [2, 0, -1])).toBeNull();
  });
});

describe('solveRoom', () => {
  it('four lines recover the camera', () => {
    const r = ok(solve(clean));
    r.camera.position.forEach((v, i) => expect(Math.abs(v - truth.position[i])).toBeLessThan(1e-6));
    expect(Math.abs(r.camera.focalPx - 1000)).toBeLessThan(1e-6);
    expect(maxWallError(truth, r.camera)).toBeLessThan(1e-6);
    expect(r.solvedFocal35).toBeCloseTo(lens, 6);
  });
  it.each(['rightFloor', 'leftFloor'] as RoomLineId[])('three lines (no %s) with the lens recover the camera', (drop) => {
    const r = ok(solve(without(clean, drop), lens));
    r.camera.position.forEach((v, i) => expect(Math.abs(v - truth.position[i])).toBeLessThan(1e-6));
    expect(Math.abs(r.camera.focalPx - 1000)).toBeLessThan(1e-6);
    expect(maxWallError(truth, r.camera)).toBeLessThan(1e-6);
    expect(r.solvedFocal35).toBeNull();
  });
  it('one-pixel noise stays within an inch', () => {
    expect(maxWallError(truth, ok(solve(noisy(clean, 1))).camera)).toBeLessThanOrEqual(1.0);
    expect(maxWallError(truth, ok(solve(without(noisy(clean, 1), 'rightFloor'), lens)).camera)).toBeLessThanOrEqual(1.0);
  });
  it('reports floor agreement', () => {
    expect(ok(solve(clean)).floorAgreement!).toBeLessThan(1e-6);
    expect(ok(solve(noisy(clean, 1))).floorAgreement!).toBeGreaterThan(0);
    expect(ok(solve(without(clean, 'rightFloor'), lens)).floorAgreement).toBeNull();
  });
  it('three lines need a lens value', () => {
    const r = solve(without(clean, 'rightFloor'), null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('lens focal length');
  });
  it('lists missing lines', () => {
    const r = solve({ leftCeiling: clean.leftCeiling, rightCeiling: clean.rightCeiling }, lens);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.missing).toEqual(expect.arrayContaining(['leftFloor', 'rightFloor']));
  });
  it('rejects swapped walls', () => {
    const swapped: Lines = {
      rightCeiling: clean.leftCeiling, rightFloor: clean.leftFloor,
      leftCeiling: clean.rightCeiling, leftFloor: clean.rightFloor,
    };
    expect(solve(swapped, lens).ok).toBe(false);
  });
  it('rejects a floor line on top of the ceiling line', () => {
    const lc = clean.leftCeiling!;
    const lines: Lines = {
      leftCeiling: lc,
      leftFloor: lc.map((p) => ({ x: p.x, y: p.y + 0.001 })) as Segment,
      rightCeiling: clean.rightCeiling,
    };
    expect(solve(lines, lens).ok).toBe(false);
  });
  const straightWorld: Record<string, [Vec3, Vec3]> = {
    rightCeiling: [[5, 92.5, 0], [90, 92.5, 0]],
    rightFloor: [[5, 0, 0], [90, 0, 0]],
    leftCeiling: [[0, 92.5, 5], [0, 92.5, 40]],
    leftFloor: [[0, 0, 5], [0, 0, 40]],
  };
  it('solves a wall seen straight-on', () => {
    const cam = lookCamera([47, 46, 150], [47, 46, 0], 0, 1000, W, H);
    const r = ok(solve(projectLines(cam, straightWorld), lens));
    r.camera.position.forEach((v, i) => expect(Math.abs(v - cam.position[i])).toBeLessThan(1e-6));
    expect(maxWallError(cam, r.camera)).toBeLessThan(1e-6);
  });
  it('nearly straight-on uses the lens', () => {
    const cam = lookCamera([47, 46, 150], [52, 46, 0], 0, 1000, W, H);
    const lines = noisy(projectLines(cam, straightWorld), 1);
    const r = ok(solve(lines, lens));
    expect(Math.abs(r.camera.focalPx - 1000)).toBeLessThan(1e-6);
    expect(maxWallError(cam, r.camera)).toBeLessThanOrEqual(1.0);
    const noLens = ok(solve(lines, null));
    expect(noLens.warnings.some((m) => m.includes('nearly straight-on'))).toBe(true);
  });
  it('warns when the solved lens disagrees', () => {
    const r = ok(solve(clean, lens * 1.3));
    expect(r.warnings).toHaveLength(1);
    expect(ok(solve(clean, lens)).warnings).toHaveLength(0);
  });
  it('warns when the two floor lines disagree', () => {
    const shifted = clean.rightFloor!.map((p) => ({ x: p.x, y: p.y + 20 })) as Segment;
    const r = ok(solve({ ...clean, rightFloor: shifted }));
    expect(r.warnings.some((m) => m.includes('floor lines disagree'))).toBe(true);
    expect(ok(solve(clean)).warnings.some((m) => m.includes('floor lines disagree'))).toBe(false);
  });
  it('flags four lines that cannot form a square corner', () => {
    // Right floor line re-drawn 1 rad off, 150 px lower: its vanishing point no longer pairs with the left wall's.
    const rf = clean.rightFloor!;
    const mid = { x: (rf[0].x + rf[1].x) / 2, y: (rf[0].y + rf[1].y) / 2 + 150 };
    const half = Math.hypot(rf[1].x - rf[0].x, rf[1].y - rf[0].y) / 2;
    const ang = Math.atan2(rf[1].y - rf[0].y, rf[1].x - rf[0].x) + 1;
    const bad: Lines = {
      ...clean,
      rightFloor: [
        { x: mid.x - half * Math.cos(ang), y: mid.y - half * Math.sin(ang) },
        { x: mid.x + half * Math.cos(ang), y: mid.y + half * Math.sin(ang) },
      ],
    };
    const withLens = ok(solve(bad, lens));
    expect(withLens.warnings.some((m) => m.includes('square corner'))).toBe(true);
    const r = solve(bad, null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('square corner');
  });
});
