import type { Board, OrientationPref, ShopAllowances } from '../model/types';
import type { CutList, PieceName } from './cutList';
import { formatInches } from '../units';
import { layOutPieces, planLumber, roughStick, splitPieces, type Leftover, type Orientation, type PlannedStick } from './lumber';

/** One frame to cut. `tag` is its short name on the diagrams ("A"). */
export interface FrameJob { id: string; name: string; tag: string; cut: CutList }
export interface ProjectStick extends PlannedStick { frameId: string; tag: string; stripWidth: number }
export interface LeftOut { id: string; reasons: string[] }
/** Every frame's sticks on one set of boards. When some frames don't fit, `sticks` holds the ones that do. */
export interface ProjectPlan {
  enough: boolean;
  /** The search stopped before trying every layout, so "no layout found" is not proof that none exists. */
  gaveUp: boolean;
  sticks: ProjectStick[]; leftovers: Leftover[]; leftOut: LeftOut[];
  orientations: Record<string, Orientation>;
  /** The fewest extra copies of one listed board that make everything fit; null when none was found. */
  buy: { boardId: string; count: number } | null;
  boardFeet: number;
}

const EPS = 1e-9;
/** Search steps per attempt: enough for real projects, and it keeps typing in the lumber form quick. */
const BUDGET = 20000;
const MAX_EXTRA = 6;

interface Strip { width: number; remaining: number; sticks: ProjectStick[] }
interface Copy { board: Board; copy: number; widthLeft: number; strips: Strip[] }
interface Option { orientation: Orientation; thickness: number; width: number; groups: { names: PieceName[]; rough: number }[] }

function optionsFor(job: FrameJob, boards: Board[], allow: ShopAllowances, pref: OrientationPref, sticks: 1 | 2): Option[] {
  // Auto starts with the orientation this frame would get on its own.
  const own = pref === 'auto' ? planLumber(job.cut, boards, allow, pref, sticks).orientation ?? 'face' : pref;
  const orientations: Orientation[] = pref === 'auto' ? [own, own === 'face' ? 'edge' : 'face'] : [pref];
  const splits = splitPieces(job.cut.pieces.map((p) => p.name), sticks);
  const out: Option[] = [];
  for (const split of splits) {
    const groups = split.map((names) => ({ names, rough: roughStick(job.cut, names, allow) }));
    for (const orientation of orientations) {
      const face = orientation === 'face';
      out.push({
        orientation, groups,
        thickness: (face ? job.cut.depth : job.cut.faceWidth) + allow.thickness,
        width: (face ? job.cut.faceWidth : job.cut.depth) + allow.widthPerStrip,
      });
    }
  }
  return out;
}

/** Puts every job on the boards, or says whether every layout was ruled out. */
function solve(jobs: { job: FrameJob; options: Option[] }[], boards: Board[], allow: ShopAllowances): { copies: Copy[]; orientations: Record<string, Orientation> } | 'none' | 'gave up' {
  const copies: Copy[] = boards.flatMap((board) => Array.from({ length: Math.max(0, board.count) }, (_, copy) => ({
    board, copy, widthLeft: board.width, strips: [],
  })));
  const size = (o: Option[]) => Math.min(...o.map((x) => x.groups.reduce((n, g) => n + g.rough, 0) * x.width));
  const order = [...jobs].sort((a, b) => size(b.options) - size(a.options)); // the biggest frame is the hardest to fit
  const orientations: Record<string, Orientation> = {};
  let steps = 0;

  const add = (c: Copy, s: Strip, job: FrameJob, o: Option, g: number): void => {
    const { names, rough } = o.groups[g];
    const offset = c.board.length - s.remaining;
    s.remaining -= rough;
    s.sticks.push({
      boardId: c.board.id, boardCopy: c.copy, strip: c.strips.indexOf(s), pieces: names,
      finalLength: rough - allow.length, roughLength: rough, offset,
      piecePositions: layOutPieces(job.cut, names, offset, allow),
      frameId: job.id, tag: job.tag, stripWidth: o.width,
    });
  };

  function place(j: number, o: Option, g: number): boolean {
    if (g === o.groups.length) return next(j + 1);
    if (++steps > BUDGET) return false;
    const { job } = order[j];
    const { rough } = o.groups[g];
    // Strips already cut to this width come first, tightest first; equal ones are interchangeable.
    const open = copies.filter((c) => c.board.roughThickness >= o.thickness - EPS)
      .flatMap((c) => c.strips.map((s) => ({ c, s })))
      .filter(({ s }) => Math.abs(s.width - o.width) < EPS && s.remaining >= rough - EPS)
      .sort((a, b) => a.s.remaining - b.s.remaining);
    const tried = new Set<string>();
    for (const { c, s } of open) {
      const key = `${s.remaining}|${c.board.roughThickness}`;
      if (tried.has(key)) continue;
      tried.add(key);
      add(c, s, job, o, g);
      if (place(j, o, g + 1)) return true;
      s.sticks.pop();
      s.remaining += rough;
    }
    for (const c of copies) {
      const b = c.board;
      if (b.roughThickness < o.thickness - EPS || b.length < rough - EPS || c.widthLeft < o.width - EPS) continue;
      const key = `new|${c.widthLeft}|${b.length}|${b.roughThickness}`;
      if (tried.has(key)) continue;
      tried.add(key);
      const s: Strip = { width: o.width, remaining: b.length, sticks: [] };
      const before = c.widthLeft;
      c.strips.push(s);
      c.widthLeft -= o.width + allow.ripKerf; // the last strip needs no kerf after it, hence the check above
      add(c, s, job, o, g);
      if (place(j, o, g + 1)) return true;
      c.strips.pop();
      c.widthLeft = before;
    }
    return false;
  }
  function next(j: number): boolean {
    if (j === order.length) return true;
    for (const o of order[j].options) {
      orientations[order[j].job.id] = o.orientation;
      if (place(j, o, 0)) return true;
      if (steps > BUDGET) return false;
    }
    return false;
  }
  if (next(0)) return { copies, orientations };
  return steps > BUDGET ? 'gave up' : 'none';
}

/** Plans all the frames on the boards together, so no length of board is counted twice. */
export function planProject(jobs: FrameJob[], boards: Board[], allow: ShopAllowances, pref: OrientationPref, sticks: 1 | 2): ProjectPlan {
  const plan: ProjectPlan = { enough: false, gaveUp: false, sticks: [], leftovers: [], leftOut: [], orientations: {}, buy: null, boardFeet: 0 };
  if (boards.length === 0 || jobs.length === 0) return plan;
  const all = jobs.map((job) => ({ job, options: optionsFor(job, boards, allow, pref, sticks) }));

  const whole = solve(all, boards, allow);
  let found = typeof whole === 'string' ? null : whole;
  if (!found) {
    plan.gaveUp = whole === 'gave up';
    // Keep as many frames as fit, in project order.
    const kept: typeof all = [];
    for (const entry of all) {
      const more = solve([...kept, entry], boards, allow);
      if (typeof more !== 'string') { kept.push(entry); found = more; continue; }
      const alone = planLumber(entry.job.cut, boards, allow, pref, sticks);
      plan.leftOut.push({
        id: entry.job.id,
        reasons: alone.enough ? ['Fits your boards on its own, but not alongside the frames already placed.'] : alone.shortfall,
      });
    }
    for (let count = 1; count <= MAX_EXTRA && !plan.buy; count++) {
      const b = boards.find((x) => typeof solve(all, boards.map((y) => (y === x ? { ...y, count: y.count + count } : y)), allow) !== 'string');
      if (b) plan.buy = { boardId: b.id, count };
    }
  }
  plan.enough = plan.leftOut.length === 0;
  if (!found) return plan;
  plan.orientations = found.orientations;
  for (const c of found.copies) {
    if (!c.strips.length) continue;
    for (const s of c.strips) {
      for (const st of s.sticks) {
        plan.sticks.push(st);
        plan.boardFeet += (c.board.roughThickness * st.stripWidth * st.roughLength) / 144;
      }
    }
    plan.leftovers.push({
      boardId: c.board.id, boardCopy: c.copy, widthLeft: c.widthLeft, stripLengthLeft: c.strips.map((s) => s.remaining),
    });
  }
  return plan;
}

/** "one more Board 1" / "2 more of Board 1 (6" × 97")". */
export function buyText(plan: ProjectPlan, boards: Board[]): string | null {
  const b = plan.buy && boards.find((x) => x.id === plan.buy!.boardId);
  if (!b || !plan.buy) return null;
  return `${plan.buy.count} more like ${b.label} (${formatInches(b.width)} wide × ${formatInches(b.length)} long × ${formatInches(b.roughThickness)} thick) would be enough for every frame.`;
}
