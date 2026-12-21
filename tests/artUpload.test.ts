import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/ui/image', () => ({
  downscaleImageSized: vi.fn(async () => ({ dataUrl: 'data:image/jpeg;base64,AAAA', width: 3000, height: 2000 })),
}));

import { renderFrameForm } from '../src/ui/frameForm';
import { defaultProject } from '../src/model/defaults';
import { computeFrame } from '../src/calc/frameGeometry';
import type { PhotoStore } from '../src/model/photoStore';

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('uploading artwork', () => {
  it('keeps the width, sets the height from the image, and ticks Keep image proportions', async () => {
    const photos: PhotoStore = { put: async () => 'k1', get: async () => null, remove: async () => undefined, keys: async () => [] };
    const p = defaultProject('wall');
    const f = p.frames[0];
    f.art.width = 24; f.art.height = 30;
    const onChange = vi.fn();
    const root = renderFrameForm(p, f, computeFrame(f), onChange, photos).el;
    const file = root.querySelector('input[type=file]') as HTMLInputElement;
    Object.defineProperty(file, 'files', { value: [new File(['x'], 'art.jpg', { type: 'image/jpeg' })], configurable: true });
    file.dispatchEvent(new Event('change'));
    await settle(); await settle();
    expect(f.art.imageKey).toBe('k1');
    expect(f.art.ratio).toBe(1.5);
    expect(f.art.keepRatio).toBe(true);
    expect(f.art.width).toBe(24);
    expect(f.art.height).toBe(16);
    const label = [...root.querySelectorAll('label')].find((l) => l.textContent === 'Keep image proportions')!;
    expect(label.hidden).toBe(false);
    expect((label.querySelector('input') as HTMLInputElement).checked).toBe(true);
    expect(onChange).toHaveBeenCalled();
  });
});
