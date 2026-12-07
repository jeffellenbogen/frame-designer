import type { Board, OrientationPref, ShopAllowances } from '../model/types';
import { stickSpan, type CutList, type PieceName } from './cutList';
import { formatInches } from '../units';

export type Orientation = 'face' | 'edge';
/** Where a piece lies along its strip: `start` is the long-point end nearest the strip start, in inches. */
export interface PiecePosition { name: PieceName; start: number; longPoint: number }
/**
 * One stick's place on a strip. `offset` is where its rough blank starts along the strip;
 * `piecePositions` are measured from the strip start (half the length allowance, then end trim,
 * then the pieces separated by kerf·√2).
 */
export interface PlannedStick {
  boardId: string; boardCopy: number; strip: number; pieces: PieceName[]; finalLength: number; roughLength: number;
  offset: number; piecePositions: PiecePosition[];
}
export interface Leftover { boardId: string; boardCopy: number; widthLeft: number; stripLengthLeft: number[] }
export interface LumberPlan {
  enough: boolean; orientation: Orientation | null; requiredThickness: number; stripWidth: number;
  sticks: PlannedStick[]; shortfall: string[]; warnings: string[]; boardFeet: number; leftovers: Leftover[];
}

const EPS = 1e-9;

interface Strip { board: Board; copy: number; index: number; remaining: number }

function attempt(cut: CutList, boards: Board[], allow: ShopAllowances, orientation: Orientation, sticks: 1 | 2): LumberPlan {
  const face = orientation === 'face';
  const requiredThickness = (face ? cut.depth : cut.faceWidth) + allow.thickness;
  const stripWidth = (face ? cut.faceWidth : cut.depth) + allow.widthPerStrip;
  const plan: LumberPlan = {
    enough: false, orientation, requiredThickness, stripWidth,
    sticks: [], shortfall: [], warnings: [], boardFeet: 0, leftovers: [],
  };

  const usable = boards.filter((b) => b.roughThickness >= requiredThickness - EPS);
  if (usable.length === 0) {
    plan.shortfall.push(`No board is thick enough: need ${formatInches(requiredThickness)} rough for this orientation.`);
    return plan;
  }

  const stripsPer = (board: Board) => Math.max(0, Math.floor((board.width + allow.ripKerf + EPS) / (stripWidth + allow.ripKerf)));
  if (!usable.some((b) => stripsPer(b) > 0)) {
    plan.shortfall.push(`No board is wide enough: need ${formatInches(stripWidth)} per strip (including allowance).`);
    return plan;
  }

  const strips: Strip[] = [];
  for (const board of usable) {
    const per = stripsPer(board);
    for (let copy = 0; copy < board.count; copy++) {
      for (let index = 0; index < per; index++) strips.push({ board, copy, index, remaining: board.length });
    }
  }
  const maxLen = strips.reduce((m, s) => Math.max(m, s.board.length), 0);

  const roughLen = (group: PieceName[]): number =>
    stickSpan(group.map((n) => cut.pieces.find((p) => p.name === n)!.longPoint), allow.sawKerf, allow.endTrim) + allow.length;

  // Pieces that cannot fit any strip are reported and left out of packing.
  const packable: PieceName[] = [];
  for (const piece of cut.pieces) {
    const len = roughLen([piece.name]);
    if (len > maxLen + EPS) {
      plan.shortfall.push(`The ${piece.name} piece needs a ${formatInches(len)} strip; longest available is ${formatInches(maxLen)}.`);
    } else packable.push(piece.name);
  }

  function place(group: PieceName[]): boolean {
    const rough = roughLen(group);
    const strip = strips.find((s) => s.remaining >= rough - EPS);
    if (!strip) return false;
    const offset = strip.board.length - strip.remaining;
    strip.remaining -= rough;
    const piecePositions: PiecePosition[] = [];
    let at = offset + allow.length / 2 + allow.endTrim;
    for (const name of group) {
      const longPoint = cut.pieces.find((p) => p.name === name)!.longPoint;
      piecePositions.push({ name, start: at, longPoint });
      at += longPoint + allow.sawKerf * Math.SQRT2;
    }
    plan.sticks.push({
      boardId: strip.board.id, boardCopy: strip.copy, strip: strip.index, pieces: group,
      finalLength: rough - allow.length, roughLength: rough, offset, piecePositions,
    });
    return true;
  }

  let current: PieceName[] = [];
  let unplaced: PieceName[] | null = null;
  for (let i = 0; i < packable.length; i++) {
    const name = packable[i];
    const forcedBreak = sticks === 2 && current.length > 0 && current[current.length - 1] === 'right';
    if (current.length > 0) {
      const need = roughLen([...current, name]);
      if (!forcedBreak && strips.some((s) => s.remaining >= need - EPS)) {
        current.push(name);
        continue;
      }
      if (!place(current)) { unplaced = [...current, ...packable.slice(i)]; break; }
      current = [];
    }
    current.push(name);
  }
  if (!unplaced && current.length > 0 && !place(current)) unplaced = current;

  if (unplaced) {
    // Count the extra full-length strips the remaining pieces would need.
    const groups: PieceName[][] = [];
    let g: PieceName[] = [];
    for (const name of unplaced) {
      const forcedBreak = sticks === 2 && g.length > 0 && g[g.length - 1] === 'right';
      if (g.length > 0 && !forcedBreak && roughLen([...g, name]) <= maxLen + EPS) g.push(name);
      else { if (g.length > 0) groups.push(g); g = [name]; }
    }
    groups.push(g);
    const fresh: number[] = [];
    for (const grp of groups) {
      const rough = roughLen(grp);
      const i = fresh.findIndex((r) => r >= rough - EPS);
      if (i >= 0) fresh[i] -= rough; else fresh.push(maxLen - rough);
    }
    plan.shortfall.push(`Not enough strips: ${fresh.length} more needed.`);
  }
  plan.enough = plan.shortfall.length === 0;

  // Board feet, leftovers and waste warnings from what was placed.
  const usedBoards = new Map<string, Board>();
  for (const s of plan.sticks) {
    const board = usable.find((b) => b.id === s.boardId)!;
    plan.boardFeet += (board.roughThickness * stripWidth * s.roughLength) / 144;
    usedBoards.set(board.id, board);
  }
  for (const board of usedBoards.values()) {
    const extra = board.roughThickness - requiredThickness;
    if (extra >= 0.5 - EPS) {
      plan.warnings.push(`${board.label} is ${formatInches(extra)} thicker than needed — consider resawing or thinner stock.`);
    }
  }
  const copies = new Map<string, Strip[]>();
  for (const s of strips) {
    if (s.remaining < s.board.length) {
      const key = `${s.board.id}#${s.copy}`;
      copies.set(key, [...(copies.get(key) ?? []), s]);
    }
  }
  for (const used of copies.values()) {
    const { board, copy } = used[0];
    plan.leftovers.push({
      boardId: board.id, boardCopy: copy,
      widthLeft: board.width - used.length * (stripWidth + allow.ripKerf),
      stripLengthLeft: used.map((s) => s.remaining),
    });
  }
  return plan;
}

function waste(plan: LumberPlan, boards: Board[]): number {
  return plan.sticks.reduce((sum, s) => {
    const b = boards.find((x) => x.id === s.boardId)!;
    return sum + (b.roughThickness - plan.requiredThickness);
  }, 0);
}

export function planLumber(cut: CutList, boards: Board[], allow: ShopAllowances, pref: OrientationPref, sticks: 1 | 2): LumberPlan {
  if (boards.length === 0) {
    return {
      enough: false, orientation: null,
      requiredThickness: cut.depth + allow.thickness, stripWidth: cut.faceWidth + allow.widthPerStrip,
      sticks: [], shortfall: ['Add the boards you plan to use.'], warnings: [], boardFeet: 0, leftovers: [],
    };
  }
  const tries: Orientation[] = pref === 'auto' ? ['face', 'edge'] : [pref];
  const plans = tries.map((o) => attempt(cut, boards, allow, o, sticks));
  const good = plans.filter((p) => p.enough);
  if (good.length === 0) return plans[0];
  return good.reduce((best, p) => (waste(p, boards) < waste(best, boards) - EPS ? p : best));
}
