import { describe, expect, it } from 'vitest';
import { unwarpWall, wallTextureScale, type RGBAImage } from '../src/calc/unwarp';
import { projectPoint } from '../src/calc/calibration';
import { wallToWorld } from '../src/calc/roomGeometry';
import { lookCamera, TRUTH_ROOM } from './helpers/roomCamera';

const W = 2560, H = 1920;
const room = TRUTH_ROOM;
const cam = lookCamera([80, 62, 110], [20, 48, 25], 0.03, 1000, W, H);

function makeSrc(): RGBAImage {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const v = x < 1280 ? 255 : 0;
      data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
    }
  }
  return { width: W, height: H, data };
}

describe('unwarpWall', () => {
  const src = makeSrc();
  const out = unwarpWall(src, cam, 'right', room, 2, [200, 200, 200]);

  it('sizes the output from the wall and pixels per inch', () => {
    expect(out.width).toBe(188);
    expect(out.height).toBe(185);
    expect(out.data.length).toBe(188 * 185 * 4);
  });

  it('samples the photo where each wall point projects', () => {
    let checked = 0;
    for (let j = 0; j < out.height; j++) {
      for (let i = 0; i < out.width; i++) {
        const wx = (i + 0.5) / 2, wy = room.wallHeight - (j + 0.5) / 2;
        const p = projectPoint(cam, wallToWorld('right', wx, wy, room));
        const r = out.data[(j * out.width + i) * 4];
        if (!p || p.x < 0 || p.y < 0 || p.x > W - 1 || p.y > H - 1) {
          expect(r).toBe(200);
          expect(out.data[(j * out.width + i) * 4 + 3]).toBe(255);
        } else if (Math.abs(p.x - 1280) >= 3) {
          expect(r).toBe(p.x < 1280 ? 255 : 0);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('left wall output width follows the left wall width', () => {
    expect(unwarpWall(src, cam, 'left', room, 2, [0, 0, 0]).width).toBe(288);
  });

  it('fills wall parts outside the photo with the neutral colour', () => {
    const left = unwarpWall(src, cam, 'left', room, 2, [200, 200, 200]);
    let outside = 0;
    for (let j = 0; j < left.height; j++) {
      for (let i = 0; i < left.width; i++) {
        const p = projectPoint(cam, wallToWorld('left', (i + 0.5) / 2, room.wallHeight - (j + 0.5) / 2, room));
        if (!p || p.x < 0 || p.y < 0 || p.x > W - 1 || p.y > H - 1) {
          const o = (j * left.width + i) * 4;
          expect([left.data[o], left.data[o + 1], left.data[o + 2], left.data[o + 3]]).toEqual([200, 200, 200, 255]);
          outside++;
        }
      }
    }
    expect(outside).toBeGreaterThan(0);
  });
});

describe('wallTextureScale', () => {
  it('caps at maxPerInch', () => {
    expect(wallTextureScale({ wallHeight: 92.5, leftWidth: 144, rightWidth: 94 })).toBe(8);
  });
  it('limits by the largest dimension', () => {
    expect(wallTextureScale({ wallHeight: 96, leftWidth: 400, rightWidth: 94 })).toBeCloseTo(5.12, 10);
  });
});
