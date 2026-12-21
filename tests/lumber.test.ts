import { describe, it, expect } from 'vitest';
import { planLumber } from '../src/calc/lumber';
import { computeCutList } from '../src/calc/cutList';
import { computeFrame } from '../src/calc/frameGeometry';
import { defaultFrame, defaultProject } from '../src/model/defaults';
import type { Board } from '../src/model/types';

const allow = defaultProject('wall').allowances;
const board = (o: Partial<Board> = {}): Board => ({
  id: 'b1', label: 'Walnut', nominal: '4/4', roughThickness: 1.0, width: 6, length: 96, count: 1, ...o,
});
const cutFor = (spec = defaultFrame(), sticks: 1 | 2 = 1) =>
  computeCutList(spec, computeFrame(spec), allow, sticks);

describe('planLumber', () => {
  it('matches the reference 4/4 case', () => {
    const p = planLumber(cutFor(), [board()], allow, 'auto', 1);
    expect(p.enough).toBe(true);
    expect(p.orientation).toBe('face');
    expect(p.requiredThickness).toBeCloseTo(1.0, 9);
    expect(p.stripWidth).toBeCloseTo(1.75, 9);
    expect(p.sticks).toHaveLength(2);
    expect(p.sticks[0].pieces).toEqual(['top', 'right', 'bottom']);
    expect(p.sticks[0].strip).toBe(0);
    expect(p.sticks[0].finalLength).toBeCloseTo(77.60355, 5);
    expect(p.sticks[0].roughLength).toBeCloseTo(83.60355, 5);
    expect(p.sticks[1].pieces).toEqual(['left']);
    expect(p.sticks[1].strip).toBe(1);
    expect(p.sticks[1].finalLength).toBeCloseTo(29.75, 6);
    expect(p.sticks[1].roughLength).toBeCloseTo(35.75, 6);
    expect(p.boardFeet).toBeCloseTo(1.45048, 5);
    expect(p.leftovers).toHaveLength(1);
    expect(p.leftovers[0].widthLeft).toBeCloseTo(2.25, 9);
    expect(p.leftovers[0].stripLengthLeft[0]).toBeCloseTo(12.39645, 5);
    expect(p.leftovers[0].stripLengthLeft[1]).toBeCloseTo(60.25, 6);
    expect(p.warnings).toEqual([]);
  });

  it('places each piece along its strip for the reference case', () => {
    const p = planLumber(cutFor(), [board()], allow, 'auto', 1);
    const [s0, s1] = p.sticks;
    expect(s0.offset).toBe(0);
    expect(s0.piecePositions.map((x) => x.name)).toEqual(['top', 'right', 'bottom']);
    expect(s0.piecePositions[0].start).toBeCloseTo(4, 9);
    expect(s0.piecePositions[0].longPoint).toBeCloseTo(23.75, 9);
    expect(s0.piecePositions[1].start).toBeCloseTo(27.92678, 5);
    expect(s0.piecePositions[1].longPoint).toBeCloseTo(27.75, 9);
    expect(s0.piecePositions[2].start).toBeCloseTo(55.85355, 5);
    expect(s1.offset).toBe(0);
    expect(s1.piecePositions).toHaveLength(1);
    expect(s1.piecePositions[0]).toMatchObject({ name: 'left' });
    expect(s1.piecePositions[0].start).toBeCloseTo(4, 9);
    expect(s1.piecePositions[0].longPoint).toBeCloseTo(27.75, 9);
  });

  it('offsets a second stick on the same strip by the first rough length', () => {
    const p = planLumber(cutFor(defaultFrame(), 2), [board({ length: 120, width: 1.75 })], allow, 'face', 2);
    expect(p.enough).toBe(true);
    expect(p.sticks).toHaveLength(2);
    expect(p.sticks[1].strip).toBe(0);
    expect(p.sticks[1].offset).toBeCloseTo(p.sticks[0].roughLength, 9);
    expect(p.sticks[1].piecePositions[0].start).toBeCloseTo(p.sticks[0].roughLength + 4, 9);
  });

  it('prefers edge orientation on an 8/4 board when auto', () => {
    const p = planLumber(cutFor(), [board({ nominal: '8/4', roughThickness: 2.0 })], allow, 'auto', 1);
    expect(p.enough).toBe(true);
    expect(p.orientation).toBe('edge');
    expect(p.requiredThickness).toBeCloseTo(1.75, 9);
    expect(p.stripWidth).toBeCloseTo(1.0, 9);
    expect(p.warnings).toEqual([]);
  });

  it('cuts 5 strips per 8/4 board in edge orientation', () => {
    const rough = { nominal: '8/4' as const, roughThickness: 2.0, length: 60 };
    const p = planLumber(cutFor(defaultFrame(), 2), [board({ ...rough, width: 6 })], allow, 'edge', 2);
    expect(p.enough).toBe(true);
    expect(p.leftovers[0].widthLeft).toBeCloseTo(6 - 2 * 1.125, 9);
    // floor((6 + 0.125) / (1.0 + 0.125)) = 5, and the boundary: 2.25 wide gives exactly 2, 2.0 wide gives 1
    expect(planLumber(cutFor(defaultFrame(), 2), [board({ ...rough, width: 2.25 })], allow, 'edge', 2).enough).toBe(true);
    expect(planLumber(cutFor(defaultFrame(), 2), [board({ ...rough, width: 2.0 })], allow, 'edge', 2).shortfall)
      .toEqual(['Not enough strips: 1 more needed.']);
  });

  it('warns about waste when forced to face on 8/4', () => {
    const p = planLumber(cutFor(), [board({ nominal: '8/4', roughThickness: 2.0 })], allow, 'face', 1);
    expect(p.enough).toBe(true);
    expect(p.orientation).toBe('face');
    expect(p.warnings).toHaveLength(1);
    expect(p.warnings[0]).toContain('1"');
    expect(p.warnings[0]).toContain('Walnut');
  });

  it('reports a short board', () => {
    const p = planLumber(cutFor(), [board({ length: 24 })], allow, 'auto', 1);
    expect(p.enough).toBe(false);
    expect(p.shortfall.some((s) => s.includes('top piece needs'))).toBe(true);
  });

  it('reports no board thick enough', () => {
    const spec = defaultFrame();
    spec.moulding.depth = 1.25;
    const p = planLumber(cutFor(spec), [board()], allow, 'auto', 1);
    expect(p.enough).toBe(false);
    expect(p.shortfall[0].startsWith('No board is thick enough')).toBe(true);
  });

  it('reports a board too narrow for one strip', () => {
    const p = planLumber(cutFor(), [board({ width: 1.5 })], allow, 'auto', 1);
    expect(p.enough).toBe(false);
    expect(p.shortfall).toEqual(['No board is wide enough: need 1 3/4" per strip (including allowance).']);
  });

  it('asks for boards when none are given', () => {
    const p = planLumber(cutFor(), [], allow, 'auto', 1);
    expect(p.enough).toBe(false);
    expect(p.shortfall).toEqual(['Add the boards you plan to use.']);
  });

  it('splits into two sticks on strips 0 and 1', () => {
    const p = planLumber(cutFor(defaultFrame(), 2), [board()], allow, 'auto', 2);
    expect(p.enough).toBe(true);
    expect(p.sticks).toHaveLength(2);
    expect(p.sticks[0].roughLength).toBeCloseTo(59.67678, 5);
    expect(p.sticks[1].roughLength).toBeCloseTo(59.67678, 5);
    expect(p.sticks.map((s) => s.strip)).toEqual([0, 1]);
  });

  it('uses a second board copy when strips run out', () => {
    const p = planLumber(cutFor(defaultFrame(), 2), [board({ width: 3, length: 60, count: 2 })], allow, 'face', 2);
    expect(p.enough).toBe(true);
    expect(p.sticks.map((s) => [s.boardCopy, s.pieces])).toEqual([
      [0, ['top', 'right']],
      [1, ['bottom', 'left']],
    ]);
  });

  it('counts missing strips', () => {
    const p = planLumber(cutFor(defaultFrame(), 2), [board({ width: 3, length: 60, count: 1 })], allow, 'face', 2);
    expect(p.enough).toBe(false);
    expect(p.shortfall).toEqual(['Not enough strips: 1 more needed.']);
  });
});

describe('a workable layout is always found', () => {
  it('the audit case: 109", 53" and two 30" strips hold a 37.6 × 30 frame', () => {
    const lp = [37.605, 30.018, 37.605, 30.018];
    const base = cutFor();
    const cut = { ...base, pieces: base.pieces.map((p, i) => ({ ...p, longPoint: lp[i] })) };
    const boards = [109, 53, 30, 30].map((length, i) => board({ id: `b${i}`, width: 2, length, count: 1 }));
    const plan = planLumber(cut, boards, allow, 'face', 1);
    expect(plan.enough).toBe(true);
    expect(plan.shortfall).toEqual([]);
    expect(plan.sticks.flatMap((s) => s.pieces)).toEqual(['top', 'right', 'bottom', 'left']);
    for (const b of boards) {
      const used = plan.sticks.filter((s) => s.boardId === b.id).reduce((n, s) => n + s.roughLength, 0);
      expect(used).toBeLessThanOrEqual(b.length + 1e-9);
      const left = plan.leftovers.find((l) => l.boardId === b.id);
      if (used > 0) expect(left!.stripLengthLeft[0]).toBeCloseTo(b.length - used, 6);
      else expect(left).toBeUndefined();
    }
  });

  it('two sticks: the break after the right piece is kept when searching', () => {
    const lp = [37.605, 30.018, 37.605, 30.018];
    const base = cutFor(defaultFrame(), 2);
    const cut = { ...base, pieces: base.pieces.map((p, i) => ({ ...p, longPoint: lp[i] })) };
    const boards = [109, 53, 30, 30, 40].map((length, i) => board({ id: `b${i}`, width: 2, length, count: 1 }));
    const plan = planLumber(cut, boards, allow, 'face', 2);
    expect(plan.enough).toBe(true);
    for (const s of plan.sticks) expect(s.pieces.join()).not.toContain('right,bottom');
  });
});
