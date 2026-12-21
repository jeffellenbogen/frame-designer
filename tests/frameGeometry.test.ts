import { describe, it, expect } from 'vitest';
import { computeFrame } from '../src/calc/frameGeometry';
import { defaultFrame, defaultProject } from '../src/model/defaults';
import type { FrameSpec } from '../src/model/types';

function frame(mut?: (f: FrameSpec) => void): FrameSpec {
  const f = defaultFrame();
  mut?.(f);
  return f;
}
const codes = (f: FrameSpec) => computeFrame(f).warnings.map((w) => w.code);

describe('defaults', () => {
  it('defaultProject has one default frame selected', () => {
    const p = defaultProject('wall');
    expect(p.frames).toHaveLength(1);
    expect(p.selectedFrameId).toBe(p.frames[0].id);
    expect(p.wall).toEqual({ width: 120, height: 96, color: '#ece8e1' });
    expect(p.frames[0].placement).toEqual({ wall: 'main', x: 60, y: 57 });
  });
});

describe('computeFrame', () => {
  it('matches the reference case', () => {
    const d = computeFrame(defaultFrame());
    expect(d.stack).toBeCloseTo(0.3425, 6);
    expect(d.rabbetDepth).toBeCloseTo(0.46875, 6);
    expect(d.frontLip).toBeCloseTo(0.28125, 6);
    expect(d.matWindow!.width).toBeCloseTo(15.75, 6);
    expect(d.matWindow!.height).toBeCloseTo(19.75, 6);
    expect(d.sight.width).toBeCloseTo(20.75, 6);
    expect(d.sight.height).toBeCloseTo(24.75, 6);
    expect(d.rabbetOpening.width).toBeCloseTo(21.5, 6);
    expect(d.rabbetOpening.height).toBeCloseTo(25.5, 6);
    expect(d.package.width).toBeCloseTo(21.375, 6);
    expect(d.package.height).toBeCloseTo(25.375, 6);
    expect(d.outer.width).toBeCloseTo(23.75, 6);
    expect(d.outer.height).toBeCloseTo(27.75, 6);
    for (const k of ['left', 'right', 'top', 'bottom'] as const) {
      expect(d.matWindowOffset![k]).toBeCloseTo(2.8125, 6);
    }
    expect(d.layers).toEqual({ glass: 0.09, mat: 0.055, art: 0.01, backing: 0.1875 });
    expect(d.warnings).toEqual([]);
  });

  it('handles a weighted bottom', () => {
    const d = computeFrame(frame((f) => { f.mat.revealBottom = 3; }));
    expect(d.sight.height).toBeCloseTo(25.25, 6);
    expect(d.outer.height).toBeCloseTo(28.25, 6);
    expect(d.matWindowOffset!.top).toBeCloseTo(2.8125, 6);
    expect(d.matWindowOffset!.bottom).toBeCloseTo(3.3125, 6);
  });

  it('handles no mat', () => {
    const d = computeFrame(frame((f) => { f.mat.enabled = false; }));
    expect(d.matWindow).toBeNull();
    expect(d.matWindowOffset).toBeNull();
    expect(d.layers.mat).toBeNull();
    expect(d.package).toEqual({ width: 16, height: 20 });
    expect(d.rabbetOpening.width).toBeCloseTo(16.125, 6);
    expect(d.rabbetOpening.height).toBeCloseTo(20.125, 6);
    expect(d.sight.width).toBeCloseTo(15.375, 6);
    expect(d.sight.height).toBeCloseTo(19.375, 6);
    expect(d.outer.width).toBeCloseTo(18.375, 6);
    expect(d.outer.height).toBeCloseTo(22.375, 6);
    expect(d.stack).toBeCloseTo(0.2875, 6);
  });

  it('handles no glass', () => {
    const d = computeFrame(frame((f) => { f.glass.enabled = false; }));
    expect(d.layers.glass).toBeNull();
    expect(d.stack).toBeCloseTo(0.2525, 6);
    expect(d.rabbetDepth).toBeCloseTo(0.40625, 6);
  });

  it('warns when a manual rabbet depth is less than the stack', () => {
    const d = computeFrame(frame((f) => { f.moulding.rabbetDepth = 0.3; }));
    expect(d.stack).toBeCloseTo(0.3425, 6);
    const w = d.warnings.find((x) => x.code === 'stack-exceeds-rabbet');
    expect(w?.level).toBe('warn');
  });

  it('warns about a thin front lip', () => {
    const d = computeFrame(frame((f) => { f.moulding.depth = 0.6; }));
    expect(d.frontLip).toBeCloseTo(0.13125, 6);
    expect(d.warnings.find((x) => x.code === 'thin-lip')?.level).toBe('warn');
  });

  it('warns about a wide rabbet and errors on one wider than the face', () => {
    const wide = computeFrame(frame((f) => { f.moulding.rabbetWidth = 0.8; }));
    expect(wide.warnings.find((x) => x.code === 'wide-rabbet')?.level).toBe('warn');
    const tooWide = computeFrame(frame((f) => { f.moulding.rabbetWidth = 1.5; }));
    expect(tooWide.warnings.find((x) => x.code === 'rabbet-too-wide')?.level).toBe('error');
  });

  it('errors when the rabbet is as deep as the moulding', () => {
    const d = computeFrame(frame((f) => { f.moulding.rabbetDepth = 0.75; }));
    expect(d.warnings.find((x) => x.code === 'rabbet-too-deep')?.level).toBe('error');
  });

  it('errors when the package would be smaller than the sight opening', () => {
    const f = defaultFrame();
    f.clearance = 0.5; // more than the 0.375 rabbet width
    const d = computeFrame(f);
    expect(d.package.width).toBeLessThan(d.sight.width);
    const w = d.warnings.find((x) => x.code === 'package-smaller-than-sight');
    expect(w?.level).toBe('error');
    expect(w?.message).toContain('fall out the front');
    expect(w?.message).toContain('reduce the clearance or widen the rabbet');
    expect(codes(defaultFrame())).not.toContain('package-smaller-than-sight');
    const even = defaultFrame();
    even.clearance = 0.375; // package exactly the sight size: rests on nothing, but is not smaller
    expect(codes(even)).not.toContain('package-smaller-than-sight');
  });

  it('errors on nonpositive input without producing NaN', () => {
    const d = computeFrame(frame((f) => { f.art.width = 0; }));
    expect(d.warnings.find((x) => x.code === 'nonpositive')?.level).toBe('error');
    expect(JSON.stringify(d)).not.toMatch(/null.*NaN|NaN/);
    const nums: number[] = [];
    JSON.stringify(d, (_k, v) => { if (typeof v === 'number') nums.push(v); return v; });
    expect(nums.every(Number.isFinite)).toBe(true);
  });

  it('never returns NaN for NaN inputs', () => {
    const d = computeFrame(frame((f) => { f.art.height = NaN; f.moulding.faceWidth = NaN; }));
    const nums: number[] = [];
    JSON.stringify(d, (_k, v) => { if (typeof v === 'number') nums.push(v); if (typeof v === 'number' && !Number.isFinite(v)) nums.push(NaN); return v; });
    expect(nums.every(Number.isFinite)).toBe(true);
    expect(codes(frame((f) => { f.art.height = NaN; }))).toContain('nonpositive');
  });
});

describe('art behind the mat must fit the rabbet', () => {
  const at = (overlap: number, reveal: number, bottom = reveal) => computeFrame(frame((f) => {
    f.mat.overlap = overlap; f.mat.reveal = reveal; f.mat.revealBottom = bottom;
  })).warnings.filter((w) => w.code.startsWith('art-'));

  it('errors when the art is bigger than the rabbet opening', () => {
    const w = at(1, 0.25); // 16" art, 15 1/4" rabbet opening
    expect(w.map((x) => [x.level, x.code])).toEqual([['error', 'art-exceeds-rabbet']]);
  });
  it('checks each side: a narrow reveal on one side is enough', () => {
    expect(at(1, 2.5, 0.25).map((x) => x.code)).toEqual(['art-exceeds-rabbet']);
  });
  it('warns when the art only sticks out past the glass and backing', () => {
    // room behind the mat: 0.375 rabbet + 0.25 reveal = 0.625 to the rabbet wall, 0.5625 to the package edge
    expect(at(0.6, 0.25).map((x) => [x.level, x.code])).toEqual([['warn', 'art-exceeds-package']]);
    expect(at(0.5625, 0.25)).toEqual([]);
  });
  it('says nothing for ordinary mats', () => { expect(at(0.125, 2.5)).toEqual([]); });
});
