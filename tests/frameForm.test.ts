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
