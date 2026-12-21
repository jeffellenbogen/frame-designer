import { describe, it, expect } from 'vitest';
import { renderFrameForm } from '../src/ui/frameForm';
import { setArtSource } from '../src/scene/frameMesh';
import { defaultProject } from '../src/model/defaults';
import { computeFrame } from '../src/calc/frameGeometry';
import type { PhotoStore } from '../src/model/photoStore';

const photos: PhotoStore = { put: async () => 'k', get: async () => null, remove: async () => undefined, keys: async () => [] };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('frame form artwork', () => {
  it('B10: a frame whose art blob is missing shows the no-image thumbnail', async () => {
    setArtSource(async () => null);
    const p = defaultProject('wall');
    const f = p.frames[0];
    f.art.imageKey = 'b10-form-missing';
    const form = renderFrameForm(p, f, computeFrame(f), () => undefined, photos);
    await tick();
    const thumb = form.el.querySelector('.art-thumb') as HTMLElement;
    expect(thumb.classList.contains('has-image')).toBe(false);
    expect(thumb.textContent).toBe('No image — a neutral placeholder is shown');
    expect(thumb.style.backgroundImage).toBe('');
  });

  it('a frame with no artwork shows the no-image thumbnail', () => {
    const p = defaultProject('wall');
    const form = renderFrameForm(p, p.frames[0], computeFrame(p.frames[0]), () => undefined, photos);
    const thumb = form.el.querySelector('.art-thumb') as HTMLElement;
    expect(thumb.classList.contains('has-image')).toBe(false);
  });
});

describe('artwork keeps the image proportions', () => {
  const input = (root: HTMLElement, label: string) =>
    [...root.querySelectorAll('label')].find((l) => l.textContent?.startsWith(label))!.querySelector('input') as HTMLInputElement;
  const type = (i: HTMLInputElement, text: string) => { i.value = text; i.dispatchEvent(new Event('input', { bubbles: true })); };
  const keep = (root: HTMLElement) =>
    [...root.querySelectorAll('label')].find((l) => l.textContent === 'Keep image proportions')!;

  function setup(ratio?: number, keepRatio?: boolean) {
    const p = defaultProject('wall');
    const f = p.frames[0];
    f.art.width = 16; f.art.height = 20;
    if (ratio) { f.art.imageKey = 'img'; f.art.ratio = ratio; f.art.keepRatio = keepRatio; }
    const form = renderFrameForm(p, f, computeFrame(f), () => undefined, photos);
    return { f, root: form.el };
  }

  it('typing a width sets the height from the image ratio, as a decimal that is not over-rounded', () => {
    const { f, root } = setup(4 / 3, true);
    type(input(root, 'Width'), '28.5');
    expect(f.art.height).toBeCloseTo(21.375, 6);
    expect(input(root, 'Height').value).toBe('21.375"');
    expect(f.typed?.['art.height']).toBe(1);
  });

  it('typing a height sets the width', () => {
    const { f, root } = setup(1.5, true);
    type(input(root, 'Height'), '20');
    expect(f.art.width).toBe(30);
    expect(input(root, 'Width').value).toBe('30"');
  });

  it('with the box unticked the sides are independent', () => {
    const { f, root } = setup(1.5, false);
    expect(keep(root).hidden).toBe(false);
    type(input(root, 'Width'), '10');
    expect(f.art.height).toBe(20);
  });

  it('ticking the box fits the height to the width', () => {
    const { f, root } = setup(2, false);
    const box = keep(root).querySelector('input') as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    expect(f.art.keepRatio).toBe(true);
    expect(f.art.height).toBe(8);
    expect(input(root, 'Height').value).toBe('8"');
  });

  it('there is no box without an image ratio', () => {
    const { root } = setup();
    expect(keep(root).hidden).toBe(true);
  });

  it('Clear drops the ratio and hides the box', () => {
    const { f, root } = setup(1.5, true);
    [...root.querySelectorAll('button')].find((b) => b.textContent === 'Clear')!.click();
    expect(f.art.ratio).toBeUndefined();
    expect(f.art.keepRatio).toBeUndefined();
    expect(keep(root).hidden).toBe(true);
  });
});
