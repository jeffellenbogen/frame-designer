import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openMaskEditor, strokeStamps } from '../src/ui/maskEditor';
import { emptyMask, type MaskImage } from '../src/calc/mask';

const W = 200, H = 100, OFF = 16; // the stage is the photo plus the fit's 16 px pad: display scale 1

describe('strokeStamps', () => {
  it('spaces stamps at most `spacing` apart and ends on the target', () => {
    const pts = strokeStamps({ x: 0, y: 0 }, { x: 10, y: 0 }, 2.5);
    expect(pts.at(-1)).toEqual({ x: 10, y: 0 });
    let prev = { x: 0, y: 0 };
    for (const p of pts) { expect(Math.hypot(p.x - prev.x, p.y - prev.y)).toBeLessThanOrEqual(2.5 + 1e-9); prev = p; }
  });

  it('is just the target for a zero-length move', () => {
    expect(strokeStamps({ x: 3, y: 4 }, { x: 3, y: 4 }, 2)).toEqual([{ x: 3, y: 4 }]);
  });
});

describe('mask editor', () => {
  const closers: (() => void)[] = [];
  const open = (mask: MaskImage = emptyMask({ width: W, height: H }), opts: { detect?: () => Promise<MaskImage> } = {}) => {
    const onSave = vi.fn();
    const photo = document.createElement('canvas');
    photo.width = W; photo.height = H;
    const ed = openMaskEditor({ photo, mask, onSave, ...opts });
    closers.push(ed.close);
    return { onSave, mask };
  };
  const canvas = () => document.querySelector<HTMLCanvasElement>('.mask-canvas')!;
  const fire = (type: string, x: number, y: number, extra: PointerEventInit = {}) =>
    canvas().dispatchEvent(new PointerEvent(type, { clientX: x + OFF, clientY: y + OFF, button: 0, pointerId: 1, bubbles: true, ...extra }));
  const stroke = (from: { x: number; y: number }, to: { x: number; y: number }, extra: PointerEventInit = {}) => {
    fire('pointerdown', from.x, from.y, extra);
    fire('pointermove', to.x, to.y, extra);
    fire('pointerup', to.x, to.y, extra);
  };
  const btn = (text: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.mask-editor-overlay button')].find((b) => b.textContent === text)!;
  const setSize = (n: number) => {
    const s = document.querySelector<HTMLInputElement>('.mask-size input')!;
    s.value = String(n);
    s.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const row = (m: MaskImage, y: number, x0: number, x1: number) => [...m.data.subarray(y * m.width + x0, y * m.width + x1 + 1)];
  const overlays = () => document.querySelectorAll('.mask-editor-overlay');

  /**
   * Clicks Save (which closes the editor) and returns the mask it passed, or `start` (default: empty)
   * when nothing had changed, as then Save just closes.
   */
  const saved = (onSave: ReturnType<typeof vi.fn>, start = emptyMask({ width: W, height: H })): MaskImage => {
    const calls = onSave.mock.calls.length;
    btn('Save').click();
    expect(overlays()).toHaveLength(0);
    return onSave.mock.calls.length > calls ? onSave.mock.calls.at(-1)![0] : start;
  };

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(W + 2 * OFF);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(H + 2 * OFF);
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, W + 2 * OFF, H + 2 * OFF));
  });
  afterEach(() => {
    closers.splice(0).forEach((c) => c());
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('paints a gap-free line in Add', () => {
    const { onSave } = open();
    setSize(10);
    stroke({ x: 10, y: 10 }, { x: 60, y: 10 });
    expect(row(saved(onSave), 10, 10, 60).every((v) => v === 255)).toBe(true);
  });

  it('Erase over the same path clears it', () => {
    const { onSave } = open();
    setSize(10);
    stroke({ x: 10, y: 10 }, { x: 60, y: 10 });
    btn('Erase').click();
    stroke({ x: 10, y: 10 }, { x: 60, y: 10 });
    expect(row(saved(onSave), 10, 10, 60).every((v) => v === 0)).toBe(true);
  });

  it('holding Alt paints with the opposite tool', () => {
    const { onSave } = open();
    setSize(10);
    stroke({ x: 10, y: 10 }, { x: 60, y: 10 });
    stroke({ x: 10, y: 10 }, { x: 60, y: 10 }, { altKey: true });
    expect(row(saved(onSave), 10, 10, 60).every((v) => v === 0)).toBe(true);
  });

  it('maps display to mask pixels when the mask is smaller than the photo', () => {
    const onSave = vi.fn();
    const photo = document.createElement('canvas');
    photo.width = W; photo.height = H;
    closers.push(openMaskEditor({ photo, mask: emptyMask({ width: W / 2, height: H / 2 }), onSave }).close);
    setSize(10);
    stroke({ x: 20, y: 20 }, { x: 120, y: 20 });
    const m = saved(onSave);
    expect(m.width).toBe(W / 2);
    expect(row(m, 10, 10, 60).every((v) => v === 255)).toBe(true);
    expect(m.data[13 * m.width + 35]).toBe(0); // radius 2.5 mask px, not 5
  });

  it('Undo restores the mask before the stroke', () => {
    const start = emptyMask({ width: W, height: H });
    start.data.fill(255, 50 * W, 51 * W); // a line at y = 50
    const { onSave } = open(start);
    setSize(10);
    stroke({ x: 10, y: 10 }, { x: 60, y: 10 });
    stroke({ x: 10, y: 50 }, { x: 60, y: 50 }, { altKey: true });
    btn('Undo').click();
    const m = saved(onSave);
    expect(row(m, 50, 0, W - 1).every((v) => v === 255)).toBe(true);
    expect(row(m, 10, 10, 60).every((v) => v === 255)).toBe(true);
  });

  it('undoing every stroke gives back the starting mask', () => {
    const start = emptyMask({ width: W, height: H });
    start.data.fill(255, 50 * W, 51 * W);
    const { onSave } = open(start);
    setSize(10);
    stroke({ x: 10, y: 10 }, { x: 60, y: 10 });
    stroke({ x: 10, y: 50 }, { x: 60, y: 50 }, { altKey: true });
    btn('Undo').click();
    btn('Undo').click();
    expect(btn('Undo').disabled).toBe(true);
    btn('Save').click();
    expect(onSave).not.toHaveBeenCalled(); // back to the starting mask exactly: nothing to save
    expect(overlays()).toHaveLength(0);
  });

  it('keeps at most 20 strokes of undo', () => {
    const { onSave } = open();
    setSize(4);
    for (let i = 0; i < 21; i++) stroke({ x: 5 + i * 8, y: 50 }, { x: 5 + i * 8, y: 50 });
    for (let i = 0; i < 25; i++) btn('Undo').click();
    expect(btn('Undo').disabled).toBe(true);
    const m = saved(onSave);
    expect(m.data[50 * W + 5]).toBe(255); // the first stroke can no longer be undone
    expect(m.data[50 * W + 13]).toBe(0);
  });

  it('Clear empties the mask', () => {
    const start = emptyMask({ width: W, height: H });
    start.data.fill(255);
    const { onSave } = open(start);
    btn('Clear').click();
    expect(saved(onSave).data.every((v) => v === 0)).toBe(true);
  });

  it('Clear can be undone', () => {
    const start = emptyMask({ width: W, height: H });
    start.data.fill(255);
    const { onSave } = open(start);
    btn('Clear').click();
    btn('Undo').click();
    expect(saved(onSave, start).data.every((v) => v === 255)).toBe(true);
  });

  it('opens with focus off Save, and an unchanged Save just closes', () => {
    const start = emptyMask({ width: W, height: H });
    start.data.fill(255, 0, W);
    const { onSave } = open(start);
    expect(document.activeElement).toBe(btn('Add'));
    btn('Save').click();
    expect(onSave).not.toHaveBeenCalled();
    expect(overlays()).toHaveLength(0);
  });

  it('Save passes a copy of the edited mask and closes', () => {
    const start = emptyMask({ width: W, height: H });
    const { onSave } = open(start);
    setSize(10);
    stroke({ x: 10, y: 10 }, { x: 60, y: 10 });
    btn('Save').click();
    expect(onSave).toHaveBeenCalledTimes(1);
    const m: MaskImage = onSave.mock.calls[0][0];
    expect(m).toMatchObject({ width: W, height: H });
    expect(row(m, 10, 10, 60).every((v) => v === 255)).toBe(true);
    expect(start.data.every((v) => v === 0)).toBe(true); // the mask it was opened with is untouched
    expect(overlays()).toHaveLength(0);
  });

  it('changing the editor after a failed save does not change what was passed', async () => {
    const onSave = vi.fn().mockRejectedValueOnce(new Error('Disk full.'));
    const photo = document.createElement('canvas');
    photo.width = W; photo.height = H;
    closers.push(openMaskEditor({ photo, mask: emptyMask({ width: W, height: H }), onSave }).close);
    setSize(10);
    stroke({ x: 10, y: 10 }, { x: 60, y: 10 });
    btn('Save').click();
    await vi.waitFor(() => expect(document.querySelector('.mask-status')!.textContent).toBe('Disk full.'));
    expect(overlays()).toHaveLength(1); // stays open so the edits aren't lost
    const passed: MaskImage = onSave.mock.calls[0][0];
    const before = passed.data.slice();
    btn('Clear').click();
    stroke({ x: 10, y: 80 }, { x: 60, y: 80 });
    expect(passed.data).toEqual(before);
  });

  it('Cancel closes without saving', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { onSave } = open();
    stroke({ x: 10, y: 10 }, { x: 60, y: 10 });
    btn('Cancel').click();
    expect(onSave).not.toHaveBeenCalled();
    expect(overlays()).toHaveLength(0);
  });

  it('Escape cancels at once with no edits, and asks first with edits', () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const { onSave } = open();
    const esc = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    stroke({ x: 10, y: 10 }, { x: 60, y: 10 });
    esc();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(overlays()).toHaveLength(1);
    btn('Undo').click();
    esc();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(overlays()).toHaveLength(0);
    expect(onSave).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(opener);
  });

  it('opens only one editor', () => {
    open();
    open();
    expect(overlays()).toHaveLength(1);
  });

  it('shows Detect again only when it can detect', () => {
    open();
    expect(btn('Detect again')).toBeUndefined();
  });

  it('Detect again replaces the mask after a confirm when there are edits', async () => {
    const found = emptyMask({ width: W, height: H });
    found.data.fill(255, 90 * W);
    const detect = vi.fn(async () => found);
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const { onSave } = open(undefined, { detect });
    stroke({ x: 10, y: 10 }, { x: 60, y: 10 });
    btn('Detect again').click();
    expect(ask).toHaveBeenCalledWith('Detecting again replaces your brush edits. Continue?');
    expect(detect).not.toHaveBeenCalled();
    btn('Detect again').click();
    expect(detect).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(btn('Detect again').disabled).toBe(false));
    const m = saved(onSave);
    expect(m.data).toEqual(found.data);
    expect(m.data).not.toBe(found.data);
  });

  it('a failed Detect again keeps the mask and says why', async () => {
    const detect = vi.fn(async (): Promise<MaskImage> => { throw new Error('No model.'); });
    const { onSave } = open(undefined, { detect });
    setSize(10);
    stroke({ x: 10, y: 10 }, { x: 60, y: 10 });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    btn('Detect again').click();
    await vi.waitFor(() => expect(document.querySelector('.mask-status')!.textContent).toBe('No model.'));
    expect(row(saved(onSave), 10, 10, 60).every((v) => v === 255)).toBe(true);
  });
});
