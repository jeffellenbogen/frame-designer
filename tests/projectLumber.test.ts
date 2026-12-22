import { describe, it, expect } from 'vitest';
import { planProject, buyText, type FrameJob, type ProjectPlan } from '../src/calc/projectLumber';
import { planLumber } from '../src/calc/lumber';
import { computeCutList } from '../src/calc/cutList';
import { computeFrame } from '../src/calc/frameGeometry';
import { defaultFrame, defaultProject } from '../src/model/defaults';
import type { Board, OrientationPref, ShopAllowances } from '../src/model/types';

const allow = defaultProject('wall').allowances;
const board = (o: Partial<Board> = {}): Board => ({
  id: 'b1', label: 'Walnut', nominal: '4/4', roughThickness: 1, width: 6, length: 96, count: 1, ...o,
});
function job(id: string, edit: (f: ReturnType<typeof defaultFrame>) => void = () => {}, sticks: 1 | 2 = 1): FrameJob {
  const f = defaultFrame();
  edit(f);
  return { id, name: `Frame ${id}`, tag: id, cut: computeCutList(f, computeFrame(f), allow, sticks) };
}

/** Physical checks that don't reuse the planner's bookkeeping. */
function check(plan: ProjectPlan, jobs: FrameJob[], boards: Board[], a: ShopAllowances): void {
  const placed = jobs.filter((j) => !plan.leftOut.some((l) => l.id === j.id));
  for (const j of placed) {
    const names = plan.sticks.filter((s) => s.frameId === j.id).flatMap((s) => s.pieces);
    expect([...names].sort()).toEqual(j.cut.pieces.map((p) => p.name).sort());
  }
  const copies = new Map<string, typeof plan.sticks>();
  for (const s of plan.sticks) {
    const k = `${s.boardId}#${s.boardCopy}`;
    copies.set(k, [...(copies.get(k) ?? []), s]);
    const b = boards.find((x) => x.id === s.boardId)!;
    const cut = jobs.find((j) => j.id === s.frameId)!.cut;
    const face = plan.orientations[s.frameId] === 'face';
    expect(s.boardCopy).toBeLessThan(b.count);
    expect(b.roughThickness).toBeGreaterThanOrEqual((face ? cut.depth : cut.faceWidth) + a.thickness - 1e-6);
    expect(s.stripWidth).toBeCloseTo((face ? cut.faceWidth : cut.depth) + a.widthPerStrip, 9);
    expect(s.offset + s.roughLength).toBeLessThanOrEqual(b.length + 1e-6);
    for (const p of s.piecePositions) {
      expect(p.longPoint).toBeCloseTo(cut.pieces.find((x) => x.name === p.name)!.longPoint, 9);
      expect(p.start).toBeGreaterThanOrEqual(s.offset + a.endTrim - 1e-6);
      expect(p.start + p.longPoint).toBeLessThanOrEqual(s.offset + s.roughLength - a.endTrim + 1e-6);
    }
  }
  for (const [k, sticks] of copies) {
    const b = boards.find((x) => x.id === k.split('#')[0])!;
    const strips = new Map<number, typeof sticks>();
    for (const s of sticks) strips.set(s.strip, [...(strips.get(s.strip) ?? []), s]);
    let width = (strips.size - 1) * a.ripKerf;
    for (const list of strips.values()) {
      width += list[0].stripWidth;
      const sorted = [...list].sort((x, y) => x.offset - y.offset);
      sorted.forEach((s, i) => {
        expect(s.stripWidth).toBeCloseTo(list[0].stripWidth, 9);
        if (i) expect(s.offset).toBeGreaterThanOrEqual(sorted[i - 1].offset + sorted[i - 1].roughLength - 1e-6);
      });
    }
    expect(width).toBeLessThanOrEqual(b.width + 1e-6);
  }
}

describe('planProject', () => {
  it('does not count one board twice', () => {
    // The board gives two 96" strips. Each frame needs about 120" of strip, so one fits and two can't.
    const jobs = [job('A', (f) => { f.art.width = 16; f.art.height = 20; }), job('B', (f) => { f.art.width = 16; f.art.height = 20; })];
    const boards = [board({ width: 4 })];
    for (const j of jobs) expect(planLumber(j.cut, boards, allow, 'auto', 1).enough).toBe(true);
    const plan = planProject(jobs, boards, allow, 'auto', 1);
    expect(plan.enough).toBe(false);
    expect(plan.leftOut.map((l) => l.id)).toEqual(['B']);
    expect(plan.leftOut[0].reasons[0]).toContain('on its own');
    check(plan, jobs, boards, allow);
    expect(plan.buy).toEqual({ boardId: 'b1', count: 1 });
    expect(buyText(plan, boards)).toContain('1 more like Walnut');
    const two = planProject(jobs, [board({ width: 4, count: 2 })], allow, 'auto', 1);
    expect(two.enough).toBe(true);
    check(two, jobs, [board({ width: 4, count: 2 })], allow);
  });

  it('lets two frames share a strip and two widths share a board', () => {
    const jobs = [job('A'), job('B', (f) => { f.moulding.faceWidth = 1; f.moulding.rabbetWidth = 0.25; })];
    const boards = [board({ width: 8, length: 144 })];
    const plan = planProject(jobs, boards, allow, 'face', 1);
    expect(plan.enough).toBe(true);
    expect(new Set(plan.sticks.map((s) => s.stripWidth)).size).toBe(2);
    check(plan, jobs, boards, allow);
  });

  it('gives the frame-alone reason when a frame fits no board', () => {
    const plan = planProject([job('A'), job('B')], [board({ roughThickness: 0.5 })], allow, 'auto', 1);
    expect(plan.enough).toBe(false);
    expect(plan.leftOut).toHaveLength(2);
    expect(plan.leftOut[0].reasons[0]).toContain('thick enough');
    expect(plan.buy).toBeNull();
    expect(planProject([job('A')], [], allow, 'auto', 1).enough).toBe(false);
  });

  it('gives valid layouts, agreeing with the one-frame planner, for random projects', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
    let enough = 0; let short = 0; let disagree = 0;
    for (let n = 0; n < 400; n++) {
      const sticks = pick<1 | 2>([1, 2]);
      const pref = pick<OrientationPref>(['auto', 'face', 'edge']);
      const count = 1 + Math.floor(rnd() * 6);
      const jobs = Array.from({ length: count }, (_, i) => job(String(i), (f) => {
        f.art.width = 5 + rnd() * 30; f.art.height = 5 + rnd() * 30;
        f.moulding.faceWidth = pick([1, 1.5, 2]); f.moulding.depth = pick([0.75, 1]);
      }, sticks));
      const boards = Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, i) => board({
        id: `b${i}`, width: 4 + rnd() * 6, length: 48 + rnd() * 96, roughThickness: pick([1, 1.25, 2.25]), count: 1 + Math.floor(rnd() * 3),
      }));
      const plan = planProject(jobs, boards, allow, pref, sticks);
      check(plan, jobs, boards, allow);
      const alone = jobs.map((j) => planLumber(j.cut, boards, allow, pref, sticks).enough);
      if (plan.enough) { enough++; expect(alone.every(Boolean)).toBe(true); } else short++;
      if (count === 1 && plan.enough !== alone[0]) disagree++;
    }
    expect(disagree).toBe(0);
    expect(enough).toBeGreaterThan(50);
    expect(short).toBeGreaterThan(50);
  }, 60000);
});
