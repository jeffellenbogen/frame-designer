import { describe, it, expect } from 'vitest';
import { computeCutList, stickSpan } from '../src/calc/cutList';
import { computeFrame } from '../src/calc/frameGeometry';
import { defaultFrame, defaultProject } from '../src/model/defaults';

const spec = defaultFrame();
const dims = computeFrame(spec);
const allow = defaultProject('wall').allowances;

describe('stickSpan', () => {
  it('matches the reference spans', () => {
    expect(stickSpan([23.75, 27.75, 23.75, 27.75], 0.125, 1)).toBeCloseTo(105.53033, 5);
    expect(stickSpan([27.75], 0.125, 1)).toBeCloseTo(29.75, 6);
  });

  it('equals the extent of the pieces laid out along a rabbeted strip', () => {
    // The rabbet is milled before mitering, so every piece keeps its short (inner) edge on the rabbet side.
    // Lay each piece out as a trapezoid (outer edge y = 0, inner edge y = F) and slide it right until its
    // closest approach to the previous piece is one 45 degree kerf (kerf / sin 45 along the stick).
    const F = 1.5, kerf = 0.125, endTrim = 1;
    const L = [23.75, 27.75, 23.75, 27.75];
    type Trap = { outer: [number, number]; inner: [number, number] };
    const trap = (x: number, len: number): Trap => ({ outer: [x, x + len], inner: [x + F, x + len - F] });
    const along = kerf / Math.sin(Math.PI / 4);
    const placed: Trap[] = [];
    let x = endTrim;
    for (const len of L) {
      const prev = placed[placed.length - 1];
      if (prev) {
        // gap to the previous piece at each edge if the new piece started at x = 0
        const t0 = trap(0, len);
        const gapOuter = t0.outer[0] - prev.outer[1];
        const gapInner = t0.inner[0] - prev.inner[1];
        x = along - Math.min(gapOuter, gapInner);
      }
      placed.push(trap(x, len));
    }
    const extent = Math.max(...placed.flatMap((t) => [t.outer[1], t.inner[1]])) + endTrim;
    expect(stickSpan(L, kerf, endTrim)).toBeCloseTo(extent, 9);
  });
});

describe('computeCutList', () => {
  it('lists pieces in order top, right, bottom, left', () => {
    const c = computeCutList(spec, dims, allow, 1);
    expect(c.faceWidth).toBe(1.5);
    expect(c.depth).toBe(0.75);
    expect(c.pieces.map((p) => p.name)).toEqual(['top', 'right', 'bottom', 'left']);
    const exp = [[23.75, 21.5, 20.75], [27.75, 25.5, 24.75], [23.75, 21.5, 20.75], [27.75, 25.5, 24.75]];
    c.pieces.forEach((p, i) => {
      expect([p.longPoint, p.atRabbet, p.atSight]).toEqual(exp[i]);
    });
  });

  it('plans one stick', () => {
    const c = computeCutList(spec, dims, allow, 1);
    expect(c.sticks).toHaveLength(1);
    expect(c.sticks[0].pieces).toEqual(['top', 'right', 'bottom', 'left']);
    expect(c.sticks[0].length).toBeCloseTo(105.53033, 5);
  });

  it('plans two sticks', () => {
    const c = computeCutList(spec, dims, allow, 2);
    expect(c.sticks.map((s) => s.pieces)).toEqual([['top', 'right'], ['bottom', 'left']]);
    expect(c.sticks[0].length).toBeCloseTo(53.67678, 5);
    expect(c.sticks[1].length).toBeCloseTo(53.67678, 5);
  });

  it('gives rabbet cut settings', () => {
    const [a, b] = computeCutList(spec, dims, allow, 1).rabbetCuts;
    expect(a).toEqual({ step: 1, setup: 'Back face down (front up), outer edge against fence', bladeHeight: 0.46875, fenceToNearSideOfBlade: 1.125 });
    expect(b).toEqual({ step: 2, setup: 'On inner edge, front face against fence', bladeHeight: 0.375, fenceToNearSideOfBlade: 0.28125 });
  });
});
