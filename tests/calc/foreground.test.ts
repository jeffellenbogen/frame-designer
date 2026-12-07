import { describe, expect, it } from 'vitest';
import { pixelToWall, type RoomCamera } from '../../src/calc/calibration';
import { fitForeground, type DepthMap } from '../../src/calc/foreground';
import { maskSize } from '../../src/calc/mask';
import { wallSize, wallToWorld, type RoomWall } from '../../src/calc/roomGeometry';
import { lookCamera, TRUTH_ROOM } from '../helpers/roomCamera';

const W = 320, H = 240;
const room = TRUTH_ROOM;
const cam: RoomCamera = lookCamera([80, 62, 110], [20, 48, 25], 0.03, 125, W, H);

/** Independent wall depth: nearest in-extent wall hit via pixelToWall, then z of R*(P-C). */
function trueZ(x: number, y: number): number {
  let best = NaN;
  for (const wall of ['left', 'right'] as RoomWall[]) {
    const h = pixelToWall(cam, { x, y }, wall, room);
    if (!h) continue;
    const s = wallSize(wall, room);
    if (h.x < 0 || h.x > s.width || h.y < 0 || h.y > s.height) continue;
    const p = wallToWorld(wall, h.x, h.y, room), r = cam.rotation, c = cam.position;
    const z = r[6] * (p[0] - c[0]) + r[7] * (p[1] - c[1]) + r[8] * (p[2] - c[2]);
    if (!(z > 0) || !(Number.isNaN(best) || z < best)) continue;
    best = z;
  }
  return best;
}

const inTable = (x: number, y: number) => x >= 0.3 * W && x < 0.6 * W && y >= 0.6 * H && y < 0.85 * H;
const inBlob = (x: number, y: number) => Math.hypot(x - 0.35 * W, y - 0.3 * H) < 18;
const inBlob2 = (x: number, y: number) => Math.hypot(x - 0.55 * W, y - 0.4 * H) < 18;

function synth(scale = 1, blob2Offset = 3): DepthMap {
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const z = trueZ(x + 0.5, y + 0.5);
    let m = 0.2;
    if (!Number.isNaN(z)) {
      const zz = inTable(x, y) ? z - 40 : inBlob(x, y) ? z - 60 : inBlob2(x, y) ? z - blob2Offset : z;
      m = 3000 / zz + 0.2;
    }
    data[y * W + x] = m * scale;
  }
  return { width: W, height: H, data };
}

const photo = { width: W, height: H };
const maskOf = (d: DepthMap) => {
  const r = fitForeground(d, cam, room, photo);
  if (!r.ok) throw new Error(r.reason);
  return r;
};

describe('fitForeground', () => {
  const r = maskOf(synth());
  const at = (x: number, y: number) => r.mask.data[y * r.mask.width + x];

  it('recovers the depth fit', () => {
    expect(Math.abs(r.a - 3000) / 3000).toBeLessThan(0.02);
    expect(Math.abs(r.b - 0.2)).toBeLessThan(0.05);
    expect(r.inlierShare).toBeGreaterThan(0.5);
  });

  it('marks the table and chandelier, not the plain wall', () => {
    let tableWall = 0, tableOn = 0, plainWall = 0, plainOn = 0, blobWall = 0, blobOn = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (Number.isNaN(trueZ(x + 0.5, y + 0.5))) continue;
      const on = at(x, y) === 255;
      if (inTable(x, y)) { tableWall++; if (on) tableOn++; }
      else if (inBlob(x, y)) { blobWall++; if (on) blobOn++; }
      else if (!inBlob2(x, y)) { plainWall++; if (on) plainOn++; }
    }
    expect(tableWall).toBeGreaterThan(500);
    expect(blobWall).toBeGreaterThan(100);
    expect(tableOn / tableWall).toBeGreaterThan(0.95);
    expect(blobOn / blobWall).toBeGreaterThan(0.95);
    expect(plainOn / plainWall).toBeLessThan(0.01);
  });

  it('leaves a blob only 3 inches in front of the wall clear', () => {
    let wall = 0, on = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!inBlob2(x, y) || Number.isNaN(trueZ(x + 0.5, y + 0.5))) continue;
      wall++; if (at(x, y) === 255) on++;
    }
    expect(wall).toBeGreaterThan(100);
    expect(on / wall).toBeLessThan(0.01);
  });

  it('is unchanged when the model value is scaled by 10', () => {
    const s = maskOf(synth(10));
    expect(s.mask.data).toEqual(r.mask.data);
  });

  it('sizes the mask from the photo', () => {
    const big = fitForeground(synth(), lookCamera([80, 62, 110], [20, 48, 25], 0.03, 1000, 2560, 1920), room, { width: 2560, height: 1920 });
    expect(big.ok).toBe(true);
    if (big.ok) {
      const s = maskSize({ width: 2560, height: 1920 });
      expect([big.mask.width, big.mask.height]).toEqual([s.width, s.height]);
      expect(big.mask.data.length).toBe(s.width * s.height);
    }
  });

  it('fails on a constant depth map', () => {
    const flat = { width: W, height: H, data: new Float32Array(W * H).fill(0.7) };
    expect(fitForeground(flat, cam, room, photo).ok).toBe(false);
  });
});

describe('fitForeground under heavy occlusion', () => {
  const wallRows: number[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!Number.isNaN(trueZ(x + 0.5, y + 0.5))) wallRows.push(y);

  // Everything at or below the cut row sits 40" in front of the wall; plus the chandelier blob.
  function check(share: number, noiseFrac = 0, falsePos = 0.02, detect = 0.9, bTol = 0.05) {
    const cut = wallRows[Math.floor(wallRows.length * (1 - share))];
    const occ = (x: number, y: number) => y >= cut || inBlob(x, y);
    const data = new Float32Array(W * H).fill(0.2);
    // Deterministic Gaussian-ish noise (sum of 4 uniforms from a seeded LCG), sigma = noiseFrac of the clear-wall m range.
    let seed = 12345;
    const uni = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    let lo = Infinity, hi = -Infinity;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const z = trueZ(x + 0.5, y + 0.5);
      if (Number.isNaN(z) || occ(x, y)) continue;
      lo = Math.min(lo, 3000 / z); hi = Math.max(hi, 3000 / z);
    }
    const sigma = noiseFrac * (hi - lo);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const z = trueZ(x + 0.5, y + 0.5);
      const noise = sigma * (uni() + uni() + uni() + uni() - 2) * Math.sqrt(3);
      if (!Number.isNaN(z)) data[y * W + x] = 3000 / (occ(x, y) ? z - 40 : z) + 0.2 + noise;
    }
    const r = fitForeground({ width: W, height: H, data }, cam, room, photo);
    if (!r.ok) throw new Error(r.reason);
    expect(Math.abs(r.a - 3000) / 3000).toBeLessThan(0.03);
    expect(Math.abs(r.b - 0.2)).toBeLessThan(bTol);
    let tN = 0, tOn = 0; let occN = 0, occOn = 0, clrN = 0, clrOn = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (Number.isNaN(trueZ(x + 0.5, y + 0.5))) continue;
      const mm = data[y * W + x], zt = trueZ(x + 0.5, y + 0.5);
      if (!occ(x, y)) { tN++; if (3000 / (mm - 0.2) < zt - 6) tOn++; }
      const on = r.mask.data[y * W + x] === 255;
      if (occ(x, y)) { occN++; if (on) occOn++; } else { clrN++; if (on) clrOn++; }
    }
        expect(occOn / occN).toBeGreaterThan(detect);
    // The fit adds no bias: it is no worse than masking with the exact a and b (the noise alone causes those).
    expect(clrOn / clrN).toBeLessThan(Math.max(falsePos, tOn / tN + 0.01));
  }

  it('holds with about 55% of the wall occluded', () => check(0.55));
  it('holds with about 55% occluded and 3% noise on the model', () => check(0.55, 0.03, 0, 0.85, 1));
  it('holds with about 70% of the wall occluded', () => check(0.7));
});


describe('fitForeground with openings and a slightly wrong camera', () => {
  const wallRows: number[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!Number.isNaN(trueZ(x + 0.5, y + 0.5))) wallRows.push(y);
  const cut = wallRows[Math.floor(wallRows.length * 0.45)]; // about 55% of the wall at or below the cut
  // An opening (window, stair well) at the far end of the left wall: 5% of the width by 35% of the height, 60" behind the wall.
  const inHole = (x: number, y: number) => x >= 0.1 * W && x < 0.15 * W && y >= 0.35 * H && y < 0.7 * H;
  const occ = (x: number, y: number) => y >= cut || inBlob(x, y);

  function scene(withHole: boolean): DepthMap {
    const data = new Float32Array(W * H).fill(0.2);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const z = trueZ(x + 0.5, y + 0.5);
      if (Number.isNaN(z)) continue;
      const zz = withHole && inHole(x, y) ? z + 60 : occ(x, y) ? z - 40 : z;
      data[y * W + x] = 3000 / zz + 0.2;
    }
    return { width: W, height: H, data };
  }

  function score(r: ReturnType<typeof fitForeground>, skipHole: boolean) {
    if (!r.ok) throw new Error(r.reason);
    let occN = 0, occOn = 0, clrN = 0, clrOn = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (Number.isNaN(trueZ(x + 0.5, y + 0.5)) || (skipHole && inHole(x, y))) continue;
      const on = r.mask.data[y * W + x] === 255;
      if (occ(x, y)) { occN++; if (on) occOn++; } else { clrN++; if (on) clrOn++; }
    }
    return { a: r.a, detect: occOn / occN, falsePos: clrOn / clrN };
  }

  it('is not captured by a region that sees beyond the wall', () => {
    const s = score(fitForeground(scene(true), cam, room, photo), true);
    expect(Math.abs(s.a - 3000) / 3000).toBeLessThan(0.03);
    expect(s.falsePos).toBeLessThan(0.02);
    expect(s.detect).toBeGreaterThan(0.9);
  });

  for (const [dx, dy] of [[2, 2], [4, 4], [4, 0], [4, -4]]) {
    it(`tolerates a calibration offset of (${dx}, ${dy}) px`, () => {
      const off = { ...cam, imageWidth: W + 2 * dx, imageHeight: H + 2 * dy };
      const s = score(fitForeground(scene(false), off, room, photo), false);
      expect(s.detect).toBeGreaterThan(0.85);
      expect(s.falsePos).toBeLessThan(0.02);
    });
  }

  it('copes with a wall that is clear only in its top 15% of rows', () => {
    // Left wall occluded below its top 15% of rows, right wall fully clear (a sofa along the long wall).
    const isLeft = (x: number, y: number) => {
      const h = pixelToWall(cam, { x: x + 0.5, y: y + 0.5 }, 'left', room);
      return !!h && h.x >= 0 && h.x <= room.leftWidth && h.y >= 0 && h.y <= room.wallHeight;
    };
    const rows: number[] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (isLeft(x, y) && !Number.isNaN(trueZ(x + 0.5, y + 0.5))) rows.push(y);
    const cutRow = rows[Math.floor(rows.length * 0.15)];
    const sofa = (x: number, y: number) => isLeft(x, y) && y >= cutRow;
    const data = new Float32Array(W * H).fill(0.2);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const z = trueZ(x + 0.5, y + 0.5);
      if (!Number.isNaN(z)) data[y * W + x] = 3000 / (sofa(x, y) ? z - 40 : z) + 0.2;
    }
    const r = fitForeground({ width: W, height: H, data }, cam, room, photo);
    if (!r.ok) throw new Error(r.reason);
    let occN = 0, occOn = 0, clrN = 0, clrOn = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (Number.isNaN(trueZ(x + 0.5, y + 0.5))) continue;
      const on = r.mask.data[y * W + x] === 255;
      if (sofa(x, y)) { occN++; if (on) occOn++; } else { clrN++; if (on) clrOn++; }
    }
    expect(Math.abs(r.a - 3000) / 3000).toBeLessThan(0.03);
    expect(occOn / occN).toBeGreaterThan(0.85);
    expect(clrOn / clrN).toBeLessThan(0.02);
  });
});
