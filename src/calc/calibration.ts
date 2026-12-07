import type { Pt, RoomLineId, RoomSetup, Segment } from '../model/types';
import { formatInches } from '../units';
import { worldToWall, type RoomDims, type RoomWall, type Vec3 } from './roomGeometry';

export interface RoomCamera {
  imageWidth: number; imageHeight: number;
  focalPx: number;
  rotation: number[];   // 9 numbers, row-major, world -> camera (x right, y down, z forward)
  position: Vec3;       // camera center in room inches
}
export interface SolveInput {
  imageWidth: number; imageHeight: number;
  lines: Partial<Record<RoomLineId, Segment>>;
  wallHeight: number; focal35: number | null;
}
export type SolveResult =
  | { ok: true; camera: RoomCamera; solvedFocal35: number | null; floorAgreement: number | null; warnings: string[] }
  | { ok: false; reason: string; missing: RoomLineId[] };

const DIAG_35 = Math.hypot(36, 24);
export function focalPxFrom35(focal35: number, w: number, h: number): number {
  return (focal35 * Math.hypot(w, h)) / DIAG_35;
}
export function focal35FromPx(focalPx: number, w: number, h: number): number {
  return (focalPx * DIAG_35) / Math.hypot(w, h);
}

// ---- small vector helpers ----
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const normalize = (a: Vec3): Vec3 => scale(a, 1 / Math.hypot(a[0], a[1], a[2]));
const finite = (v: number[]) => v.every(Number.isFinite);

const BAD_CORNER = "These lines don't form a corner — check that each line is on the wall it's named for.";
const NOT_SQUARE = "These lines don't fit a square corner — check each line is on the wall it's named for.";
const fail = (reason: string, missing: RoomLineId[] = []): SolveResult => ({ ok: false, reason, missing });

function toCamera(cam: RoomCamera, p: Vec3): Vec3 {
  const r = cam.rotation;
  const d = sub(p, cam.position);
  return [
    r[0] * d[0] + r[1] * d[1] + r[2] * d[2],
    r[3] * d[0] + r[4] * d[1] + r[5] * d[2],
    r[6] * d[0] + r[7] * d[1] + r[8] * d[2],
  ];
}

export function projectPoint(cam: RoomCamera, p: Vec3): Pt | null {
  const c = toCamera(cam, p);
  if (c[2] <= 1e-6) return null;
  return { x: (cam.focalPx * c[0]) / c[2] + cam.imageWidth / 2, y: (cam.focalPx * c[1]) / c[2] + cam.imageHeight / 2 };
}

export function projectSegment(cam: RoomCamera, a: Vec3, b: Vec3): Segment | null {
  const NEAR = 0.1;
  let ca = toCamera(cam, a), cb = toCamera(cam, b);
  if (ca[2] < NEAR && cb[2] < NEAR) return null;
  if (ca[2] < NEAR) ca = lerpToNear(ca, cb, NEAR);
  else if (cb[2] < NEAR) cb = lerpToNear(cb, ca, NEAR);
  const px = (c: Vec3): Pt => ({ x: (cam.focalPx * c[0]) / c[2] + cam.imageWidth / 2, y: (cam.focalPx * c[1]) / c[2] + cam.imageHeight / 2 });
  return [px(ca), px(cb)];
}
function lerpToNear(behind: Vec3, front: Vec3, near: number): Vec3 {
  const t = (near - behind[2]) / (front[2] - behind[2]);
  return [behind[0] + (front[0] - behind[0]) * t, behind[1] + (front[1] - behind[1]) * t, near];
}

/** World-space direction of the ray through a pixel (R^T * (dx, dy, 1)), written into `out`. */
export function pixelRayDirection(cam: RoomCamera, x: number, y: number, out: Vec3): void {
  const dx = (x - cam.imageWidth / 2) / cam.focalPx, dy = (y - cam.imageHeight / 2) / cam.focalPx;
  const r = cam.rotation;
  out[0] = r[0] * dx + r[3] * dy + r[6];
  out[1] = r[1] * dx + r[4] * dy + r[7];
  out[2] = r[2] * dx + r[5] * dy + r[8];
}

export function pixelToWall(cam: RoomCamera, p: Pt, wall: RoomWall, room: RoomDims): { x: number; y: number } | null {
  const dw: Vec3 = [0, 0, 0];
  pixelRayDirection(cam, p.x, p.y, dw);
  const ax = wall === 'right' ? 2 : 0; // wall plane: right z = 0, left x = 0
  if (Math.abs(dw[ax]) < 1e-12) return null;
  const t = -cam.position[ax] / dw[ax];
  if (!(t > 0)) return null;
  const hit: Vec3 = [cam.position[0] + dw[0] * t, cam.position[1] + dw[1] * t, cam.position[2] + dw[2] * t];
  return worldToWall(wall, hit, room);
}

export function solveProjectRoom(room: RoomSetup): SolveResult {
  return solveRoom({
    imageWidth: room.photo.width, imageHeight: room.photo.height,
    lines: room.lines, wallHeight: room.wallHeight, focal35: room.focal35,
  });
}

export function solveRoom(input: SolveInput): SolveResult {
  const { imageWidth: w, imageHeight: h, lines, wallHeight } = input;
  const cx = w / 2, cy = h / 2;

  // 2. required lines
  const missing = (['leftCeiling', 'leftFloor', 'rightCeiling', 'rightFloor'] as RoomLineId[]).filter((k) => !lines[k]);
  const needFloor = !lines.leftFloor && !lines.rightFloor;
  if (!lines.leftCeiling || !lines.rightCeiling || needFloor) {
    return fail('Draw both ceiling lines and at least one floor line.', missing);
  }

  // 1. homogeneous lines, normalised so (a, b) is a unit vector
  const lineOf = (s: Segment): Vec3 => {
    const l = cross([s[0].x, s[0].y, 1], [s[1].x, s[1].y, 1]);
    const n = Math.hypot(l[0], l[1]);
    return n > 0 ? scale(l, 1 / n) : l;
  };
  const lLC = lineOf(lines.leftCeiling), lRC = lineOf(lines.rightCeiling);
  const lLF = lines.leftFloor ? lineOf(lines.leftFloor) : null;
  const lRF = lines.rightFloor ? lineOf(lines.rightFloor) : null;
  if (!finite([...lLC, ...lRC, ...(lLF ?? []), ...(lRF ?? [])])) return fail(BAD_CORNER);

  const planeNormal = (l: Vec3, f: number): Vec3 => normalize([l[0] * f, l[1] * f, l[0] * cx + l[1] * cy + l[2]]);
  const isInfinite = (vp: Vec3) => Math.abs(vp[2]) < 1e-9;
  const vpL = lLF ? cross(lLC, lLF) : null;
  const vpR = lRF ? cross(lRC, lRF) : null;
  if ((vpL && Math.hypot(...vpL) < 1e-12) || (vpR && Math.hypot(...vpR) < 1e-12)) return fail(BAD_CORNER);

  // 4. focal length
  const warnings: string[] = [];
  const f35px = input.focal35 !== null && input.focal35 > 0 ? focalPxFrom35(input.focal35, w, h) : null;
  let f: number | null = null;
  let lineF: number | null = null;
  if (vpL && vpR && !isInfinite(vpL) && !isInfinite(vpR)) {
    const a: Pt = { x: vpL[0] / vpL[2] - cx, y: vpL[1] / vpL[2] - cy };
    const b: Pt = { x: vpR[0] / vpR[2] - cx, y: vpR[1] / vpR[2] - cy };
    const f2 = -(a.x * b.x + a.y * b.y);
    const limit = 3 * Math.hypot(w, h);
    const wellConditioned = Math.hypot(a.x, a.y) <= limit && Math.hypot(b.x, b.y) <= limit;
    if (f2 > 0 && Number.isFinite(f2)) {
      lineF = Math.sqrt(f2);
      if (wellConditioned || f35px === null) {
        f = lineF;
        if (!wellConditioned) {
          warnings.push('One wall is nearly straight-on to the camera; enter the lens focal length for best accuracy.');
        } else if (f35px !== null && Math.abs(f - f35px) / f35px > 0.15) {
          warnings.push('The lens value you entered disagrees with the lines by more than 15%; using the value solved from the lines.');
        }
      }
    } else if (f2 <= 0 && wellConditioned) {
      // Four lines whose vanishing points can't belong to perpendicular walls (usually a line on the wrong wall).
      if (f35px === null) return fail(NOT_SQUARE);
      warnings.push(NOT_SQUARE);
    }
  }
  if (f === null) {
    if (f35px === null) return fail('Add the fourth line, or enter the lens focal length.');
    f = f35px;
  }

  // 5. wall directions (camera space)
  const dirOf = (vp: Vec3): Vec3 => normalize([vp[0] - cx * vp[2], vp[1] - cy * vp[2], f! * vp[2]]);
  let dL: Vec3 | null = vpL ? dirOf(vpL) : null;
  let dR: Vec3 | null = vpR ? dirOf(vpR) : null;
  if (!dR) dR = normalize(cross(dL!, planeNormal(lRC, f)));
  if (!dL) dL = normalize(cross(dR, planeNormal(lLC, f)));
  dR = normalize(sub(dR, scale(dL, dot(dR, dL))));

  // 6. signs
  const top = cross(lLC, lRC);
  if (Math.abs(top[2]) < 1e-12 || !finite(top)) return fail(BAD_CORNER);
  const rTop: Vec3 = [(top[0] - cx * top[2]) / f / top[2], (top[1] - cy * top[2]) / f / top[2], 1];
  const ray = (p: Pt): Vec3 => [(p.x - cx) / f!, (p.y - cy) / f!, 1];
  const fixSign = (d: Vec3, seg: Segment): Vec3 => {
    const m = ray({ x: (seg[0].x + seg[1].x) / 2, y: (seg[0].y + seg[1].y) / 2 });
    // least squares for rTop + t d = mu m  ->  [d, -m][t, mu]^T = -rTop
    const a11 = dot(d, d), a12 = -dot(d, m), a22 = dot(m, m);
    const b1 = -dot(d, rTop), b2 = dot(m, rTop);
    const det = a11 * a22 - a12 * a12;
    if (!(Math.abs(det) > 1e-14)) return d;
    const t = (b1 * a22 - a12 * b2) / det;
    return t < 0 ? scale(d, -1) : d;
  };
  dL = fixSign(dL, lines.leftCeiling);
  dR = fixSign(dR, lines.rightCeiling);
  const up = cross(dL, dR);

  // 7. scale and position
  const floorNormals = [lLF, lRF].filter((l): l is Vec3 => l !== null).map((l) => planeNormal(l, f!));
  let num = 0, den = 0;
  for (const n of floorNormals) { num += dot(n, up) * dot(n, rTop); den += dot(n, up) ** 2; }
  const hh = num / den;
  if (!(den >= 1e-12) || !Number.isFinite(hh) || hh <= 1e-4) return fail(BAD_CORNER);
  const s = wallHeight / hh;
  const tCam = sub(scale(rTop, s), scale(up, wallHeight));
  const rotation = [dR[0], up[0], dL[0], dR[1], up[1], dL[1], dR[2], up[2], dL[2]];
  const position: Vec3 = [
    -(rotation[0] * tCam[0] + rotation[3] * tCam[1] + rotation[6] * tCam[2]),
    -(rotation[1] * tCam[0] + rotation[4] * tCam[1] + rotation[7] * tCam[2]),
    -(rotation[2] * tCam[0] + rotation[5] * tCam[1] + rotation[8] * tCam[2]),
  ];
  if (!finite(position) || !finite(rotation)) return fail(BAD_CORNER);

  // 8. sanity checks
  if (position[0] <= 0 || position[2] <= 0) {
    return fail("The solved camera ends up behind a wall — check that the left and right lines aren't swapped.");
  }
  let floorAgreement: number | null = null;
  if (lLF && lRF) {
    const hOf = (l: Vec3) => { const n = planeNormal(l, f!); return dot(n, rTop) / dot(n, up); };
    floorAgreement = (wallHeight * Math.abs(hOf(lLF) - hOf(lRF))) / hh;
    if (!Number.isFinite(floorAgreement)) floorAgreement = null;
    else if (floorAgreement > 1) {
      warnings.push(`The two floor lines disagree by ${formatInches(floorAgreement)} — check that both follow where the baseboard meets the floor.`);
    }
  }
  return {
    ok: true,
    camera: { imageWidth: w, imageHeight: h, focalPx: f, rotation, position },
    solvedFocal35: lineF !== null ? focal35FromPx(lineF, w, h) : null,
    floorAgreement,
    warnings,
  };
}
