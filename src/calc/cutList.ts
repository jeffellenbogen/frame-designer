import type { FrameDims, FrameSpec, ShopAllowances } from '../model/types';

export type PieceName = 'top' | 'right' | 'bottom' | 'left';
export interface PieceCut { name: PieceName; longPoint: number; atRabbet: number; atSight: number }
export interface StickPlan { pieces: PieceName[]; length: number }
/** The kept part runs between fence and blade, so the fence is set to the blade's near (fence-side) face. */
export interface RabbetCut { step: 1 | 2; setup: string; bladeHeight: number; fenceToNearSideOfBlade: number }
export interface CutList {
  faceWidth: number; depth: number;
  pieces: PieceCut[]; sticks: StickPlan[];
  rabbetCuts: [RabbetCut, RabbetCut];
}

/**
 * Stick length needed to cut the given mitered pieces end to end.
 * The rabbet is milled before mitering, so every piece keeps its short (inner) edge on the stick's rabbet
 * edge: pieces cannot nest as alternating trapezoids, and each needs its full long point plus one 45° kerf.
 */
export function stickSpan(longPoints: number[], sawKerf: number, endTrim: number): number {
  const n = longPoints.length;
  const sum = longPoints.reduce((a, b) => a + b, 0);
  return sum + (n - 1) * sawKerf * Math.SQRT2 + 2 * endTrim;
}

export function computeCutList(spec: FrameSpec, dims: FrameDims, allow: ShopAllowances, sticks: 1 | 2): CutList {
  const F = spec.moulding.faceWidth;
  const mk = (name: PieceName, horizontal: boolean): PieceCut => {
    const k = horizontal ? 'width' : 'height';
    return { name, longPoint: dims.outer[k], atRabbet: dims.rabbetOpening[k], atSight: dims.sight[k] };
  };
  const pieces: PieceCut[] = [mk('top', true), mk('right', false), mk('bottom', true), mk('left', false)];
  const groups: PieceName[][] = sticks === 1
    ? [['top', 'right', 'bottom', 'left']]
    : [['top', 'right'], ['bottom', 'left']];
  const plans: StickPlan[] = groups.map((names) => ({
    pieces: names,
    length: stickSpan(names.map((n) => pieces.find((p) => p.name === n)!.longPoint), allow.sawKerf, allow.endTrim),
  }));
  return {
    faceWidth: F,
    depth: spec.moulding.depth,
    pieces,
    sticks: plans,
    rabbetCuts: [
      { step: 1, setup: 'Back face down (front up), outer edge against fence', bladeHeight: dims.rabbetDepth, fenceToNearSideOfBlade: F - spec.moulding.rabbetWidth },
      { step: 2, setup: 'On inner edge, front face against fence', bladeHeight: spec.moulding.rabbetWidth, fenceToNearSideOfBlade: spec.moulding.depth - dims.rabbetDepth },
    ],
  };
}
