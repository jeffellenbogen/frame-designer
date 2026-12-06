import { describe, it, expect } from 'vitest';
import { computeCutList, stickSpan } from '../src/calc/cutList';
import { computeFrame } from '../src/calc/frameGeometry';
import { defaultFrame, defaultProject } from '../src/model/defaults';

const spec = defaultFrame();
const dims = computeFrame(spec);
const allow = defaultProject('wall').allowances;

describe('stickSpan', () => {
  it('matches the reference spans', () => {
    expect(stickSpan([23.75, 27.75, 23.75, 27.75], 1.5, 0.125, 1)).toBeCloseTo(101.03033, 5);
    expect(stickSpan([27.75], 1.5, 0.125, 1)).toBeCloseTo(29.75, 6);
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
    expect(c.sticks[0].length).toBeCloseTo(101.03033, 5);
  });

  it('plans two sticks', () => {
    const c = computeCutList(spec, dims, allow, 2);
    expect(c.sticks.map((s) => s.pieces)).toEqual([['top', 'right'], ['bottom', 'left']]);
    expect(c.sticks[0].length).toBeCloseTo(52.17678, 5);
    expect(c.sticks[1].length).toBeCloseTo(52.17678, 5);
  });

  it('gives rabbet cut settings', () => {
    const [a, b] = computeCutList(spec, dims, allow, 1).rabbetCuts;
    expect(a).toEqual({ step: 1, setup: 'Face down, outer edge against fence', bladeHeight: 0.46875, fenceToFarSideOfBlade: 1.125 });
    expect(b).toEqual({ step: 2, setup: 'On inner edge, front face against fence', bladeHeight: 0.375, fenceToFarSideOfBlade: 0.28125 });
  });
});
