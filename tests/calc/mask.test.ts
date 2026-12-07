import { describe, it, expect } from 'vitest';
import { emptyMask, maskSize, maskToRGBA, rgbaToMask, stampBrush, MASK_LONG_EDGE } from '../../src/calc/mask';

describe('maskSize', () => {
  it('scales the long edge down to 1280', () => {
    expect(MASK_LONG_EDGE).toBe(1280);
    expect(maskSize({ width: 2560, height: 1920 })).toEqual({ width: 1280, height: 960 });
    expect(maskSize({ width: 1920, height: 2560 })).toEqual({ width: 960, height: 1280 });
  });
  it('keeps a smaller photo at its own size', () => {
    expect(maskSize({ width: 800, height: 600 })).toEqual({ width: 800, height: 600 });
  });
});

describe('stampBrush', () => {
  it('fills a disc and leaves pixels outside it', () => {
    const m = emptyMask({ width: 20, height: 20 });
    stampBrush(m, 10, 10, 3, 255);
    expect(m.data[10 * 20 + 10]).toBe(255);
    expect(m.data[10 * 20 + 12]).toBe(255);
    expect(m.data[10 * 20 + 14]).toBe(0);
  });
  it('erases with 0', () => {
    const m = emptyMask({ width: 20, height: 20 });
    stampBrush(m, 10, 10, 5, 255);
    stampBrush(m, 10, 10, 2, 0);
    expect(m.data[10 * 20 + 10]).toBe(0);
    expect(m.data[10 * 20 + 14]).toBe(255);
  });
  it('clamps at the edges without throwing', () => {
    const m = emptyMask({ width: 20, height: 20 });
    expect(() => stampBrush(m, 0, 0, 3, 255)).not.toThrow();
    expect(() => stampBrush(m, 19, 19, 50, 255)).not.toThrow();
    expect(m.data.length).toBe(400);
    expect(m.data[0]).toBe(255);
  });
});

describe('RGBA conversion', () => {
  it('round trips a mask with a stamped disc', () => {
    const m = emptyMask({ width: 16, height: 12 });
    stampBrush(m, 8, 6, 4, 255);
    const rgba = maskToRGBA(m);
    expect(rgba.width).toBe(16);
    expect(rgba.data[(6 * 16 + 8) * 4 + 3]).toBe(255);
    const back = rgbaToMask(rgba);
    expect(back.width).toBe(16);
    expect(back.height).toBe(12);
    expect(Array.from(back.data)).toEqual(Array.from(m.data));
  });
  it('thresholds the red channel at 128', () => {
    const img = { width: 2, height: 1, data: new Uint8ClampedArray([127, 0, 0, 255, 128, 0, 0, 255]) };
    expect(Array.from(rgbaToMask(img).data)).toEqual([0, 255]);
  });
});
