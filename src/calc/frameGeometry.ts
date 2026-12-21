import { ceil32, formatInches, formatSize } from '../units';
import { RABBET_AUTO_EXTRA, THIN_LIP } from '../model/defaults';
import type { FrameDims, FrameSpec, Size, Warning } from '../model/types';

const EPS = 1e-9;

/** Non-finite values become 0 so NaN can never propagate. */
function fin(x: number): number {
  return Number.isFinite(x) ? x : 0;
}
function pos(x: number): number {
  return Math.max(0, fin(x));
}
function size(width: number, height: number): Size {
  return { width: pos(width), height: pos(height) };
}

export function computeFrame(spec: FrameSpec): FrameDims {
  const warnings: Warning[] = [];
  const artW = fin(spec.art.width);
  const artH = fin(spec.art.height);
  const face = fin(spec.moulding.faceWidth);
  const depth = fin(spec.moulding.depth);
  const R = pos(spec.moulding.rabbetWidth);
  const c = pos(spec.clearance);

  const matOn = spec.mat.enabled;
  const glassT = spec.glass.enabled ? pos(spec.glass.thickness) : null;
  const matT = matOn ? pos(spec.mat.thickness) : null;
  const artT = pos(spec.art.thickness);
  const backT = pos(spec.backing.thickness);
  const stack = (glassT ?? 0) + (matT ?? 0) + artT + backT;

  const manualDepth = spec.moulding.rabbetDepth;
  const rabbetDepth = manualDepth !== null && Number.isFinite(manualDepth)
    ? pos(manualDepth)
    : ceil32(stack + RABBET_AUTO_EXTRA);
  const frontLip = pos(depth - rabbetDepth);

  let matWindow: Size | null = null;
  let matWindowOffset: FrameDims['matWindowOffset'] = null;
  let sight: Size;
  let rabbetOpening: Size;
  let pkg: Size;

  let nonpositive = artW <= 0 || artH <= 0 || face <= 0 || depth <= 0;

  if (matOn) {
    const overlap = pos(spec.mat.overlap);
    const reveal = pos(spec.mat.reveal);
    const revealBottom = pos(spec.mat.revealBottom);
    const winW = artW - 2 * overlap;
    const winH = artH - 2 * overlap;
    if (winW <= 0 || winH <= 0) nonpositive = true;
    matWindow = size(winW, winH);
    sight = size(matWindow.width + 2 * reveal, matWindow.height + reveal + revealBottom);
    rabbetOpening = size(sight.width + 2 * R, sight.height + 2 * R);
    pkg = size(rabbetOpening.width - 2 * c, rabbetOpening.height - 2 * c);
    matWindowOffset = {
      left: R - c + reveal,
      right: R - c + reveal,
      top: R - c + reveal,
      bottom: R - c + revealBottom,
    };
  } else {
    pkg = size(artW, artH);
    rabbetOpening = size(pkg.width + 2 * c, pkg.height + 2 * c);
    sight = size(rabbetOpening.width - 2 * R, rabbetOpening.height - 2 * R);
  }
  const rim = Math.max(0, face - R);
  const outer = size(rabbetOpening.width + 2 * rim, rabbetOpening.height + 2 * rim);

  if (nonpositive) {
    warnings.push({
      level: 'error',
      code: 'nonpositive',
      message: 'Art size, mat overlap, moulding width and moulding depth must all leave a positive size.',
    });
  }
  if (R >= face - EPS && face > 0) {
    warnings.push({
      level: 'error',
      code: 'rabbet-too-wide',
      message: `The rabbet width (${formatInches(R)}) is as wide as the moulding face (${formatInches(face)}).`,
    });
  } else if (face > 0 && R >= face / 2 - EPS) {
    warnings.push({
      level: 'warn',
      code: 'wide-rabbet',
      message: `The rabbet width (${formatInches(R)}) is half the moulding face (${formatInches(face)}) or more, which leaves a weak lip.`,
    });
  }
  if (depth > 0 && rabbetDepth >= depth - EPS) {
    warnings.push({
      level: 'error',
      code: 'rabbet-too-deep',
      message: `The rabbet depth (${formatInches(rabbetDepth)}) is as deep as the moulding (${formatInches(depth)}).`,
    });
  } else if (depth > 0 && frontLip < THIN_LIP - EPS) {
    warnings.push({
      level: 'warn',
      code: 'thin-lip',
      message: `The front lip (${formatInches(frontLip)}) is thinner than ${formatInches(THIN_LIP)}.`,
    });
  }
  if (!nonpositive && (pkg.width < sight.width - EPS || pkg.height < sight.height - EPS)) {
    warnings.push({
      level: 'error',
      code: 'package-smaller-than-sight',
      message: `The glass, mat and backing (${formatSize(pkg)}) would be smaller than the frame opening (${formatSize(sight)}) and fall out the front — reduce the clearance or widen the rabbet.`,
    });
  }
  if (!nonpositive && matWindowOffset) {
    // The art is centred on the window and reaches `overlap` past it on every side. Behind the mat there is
    // the offset to the package edge, then the clearance, before the rabbet wall.
    const over = pos(spec.mat.overlap) - Math.min(...Object.values(matWindowOffset));
    if (over > c + EPS) {
      warnings.push({
        level: 'error',
        code: 'art-exceeds-rabbet',
        message: `The art (${formatSize({ width: artW, height: artH })}) doesn't fit in the rabbet (${formatSize(rabbetOpening)}) behind this mat — reduce the overlap or widen the reveal.`,
      });
    } else if (over > EPS) {
      warnings.push({
        level: 'warn',
        code: 'art-exceeds-package',
        message: `The art sticks out past the glass and backing by ${formatInches(over, { decimal: true })} and uses up clearance — reduce the overlap or widen the reveal.`,
      });
    }
  }
  if (manualDepth !== null && stack > rabbetDepth + EPS) {
    warnings.push({
      level: 'warn',
      code: 'stack-exceeds-rabbet',
      message: `The glass, mat, art and backing stack (${formatInches(stack)}) is deeper than the rabbet (${formatInches(rabbetDepth)}).`,
    });
  }

  return {
    matWindow,
    sight,
    rabbetOpening,
    package: pkg,
    outer,
    stack,
    rabbetDepth,
    frontLip,
    matWindowOffset,
    layers: { glass: glassT, mat: matT, art: artT, backing: backT },
    warnings,
  };
}
