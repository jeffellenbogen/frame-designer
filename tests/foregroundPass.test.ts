import { describe, it, expect, vi } from 'vitest';
import { ForegroundOverlay, foregroundPassNeeded } from '../src/scene/foregroundOverlay';

const mask = (key: string) => ({ key, canvas: document.createElement('canvas') });

describe('foregroundPassNeeded', () => {
  it('is true only for the photo view with a room and a mask', () => {
    expect(foregroundPassNeeded('photo', true, true)).toBe(true);
    expect(foregroundPassNeeded('photo', true, false)).toBe(false);
    expect(foregroundPassNeeded('photo', false, true)).toBe(false);
    for (const v of ['corner', 'left', 'right', 'front', 'orbit']) expect(foregroundPassNeeded(v, true, true)).toBe(false);
  });
});

describe('ForegroundOverlay', () => {
  it('disposes the mask texture on setMask(null)', () => {
    const o = new ForegroundOverlay();
    o.setMask(mask('a'));
    const t = (o as unknown as { mask: { texture: { dispose(): void } } }).mask.texture;
    const spy = vi.spyOn(t, 'dispose');
    o.setMask(null);
    expect(spy).toHaveBeenCalledOnce();
    expect(o.hasMask).toBe(false);
  });
  it('swapping keys disposes the old texture; the same key keeps it', () => {
    const o = new ForegroundOverlay();
    o.setMask(mask('a'));
    const t = (o as unknown as { mask: { texture: { dispose(): void } } }).mask.texture;
    const spy = vi.spyOn(t, 'dispose');
    o.setMask(mask('a'));
    expect(spy).not.toHaveBeenCalled();
    o.setMask(mask('b'));
    expect(spy).toHaveBeenCalledOnce();
    expect(o.hasMask).toBe(true);
  });
});
