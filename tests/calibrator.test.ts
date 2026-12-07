import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fitRect, toCanvas, toPhoto, hitHandle, loupeRect, extendToImage } from '../src/ui/calibratorDraw';
import { openCalibrator } from '../src/ui/calibrator';
import type { RoomSetup, Segment } from '../src/model/types';
import { lookCamera, projectLines } from './helpers/roomCamera';

const W = 2560, H = 1920;

describe('calibrator drawing helpers', () => {
  it('fits the photo inside the box, centred', () => {
    expect(fitRect(2560, 1920, 1000, 800, 0)).toEqual({ scale: 0.390625, ox: 0, oy: 25 });
  });

  it('round-trips photo and canvas points', () => {
    const fit = fitRect(W, H, 1234, 777);
    const p = { x: 1021.5, y: 333.25 };
    const back = toPhoto(fit, toCanvas(fit, p));
    expect(back.x).toBeCloseTo(p.x, 9);
    expect(back.y).toBeCloseTo(p.y, 9);
  });

  it('finds the nearest handle within the radius', () => {
    const lines: RoomSetup['lines'] = {
      leftCeiling: [{ x: 100, y: 100 }, { x: 500, y: 120 }],
      rightFloor: [{ x: 108, y: 100 }, { x: 900, y: 900 }],
    };
    expect(hitHandle(lines, { x: 105, y: 100 }, 10)).toEqual({ id: 'rightFloor', end: 0 });
    expect(hitHandle(lines, { x: 498, y: 121 }, 10)).toEqual({ id: 'leftCeiling', end: 1 });
    expect(hitHandle(lines, { x: 300, y: 300 }, 10)).toBeNull();
  });

  it('keeps the loupe inside the box near the right and bottom edges', () => {
    const box = { width: 800, height: 600 };
    for (const pointer of [{ x: 795, y: 300 }, { x: 400, y: 598 }, { x: 799, y: 599 }, { x: 2, y: 2 }]) {
      const r = loupeRect(pointer, 160, box);
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + 160).toBeLessThanOrEqual(box.width);
      expect(r.y + 160).toBeLessThanOrEqual(box.height);
    }
  });

  it('extends a segment to the image edges', () => {
    const seg = extendToImage([{ x: 1000, y: 960 }, { x: 1200, y: 960 }], W, H)!;
    const xs = [seg[0].x, seg[1].x].sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(0, 9);
    expect(xs[1]).toBeCloseTo(W, 9);
    expect(seg[0].y).toBeCloseTo(960, 9);
    expect(seg[1].y).toBeCloseTo(960, 9);
    expect(extendToImage([{ x: 5, y: 5 }, { x: 5, y: 5 }], W, H)).toBeNull();
  });
});

describe('calibration overlay', () => {
  const overlays = () => document.querySelectorAll('.calibrator-overlay');
  const closers: (() => void)[] = [];
  const photo = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
  const makeRoom = (): RoomSetup => ({
    photo: { key: 'p1', width: W, height: H },
    wallHeight: 92.5, leftWidth: 144, rightWidth: 94, focal35: 14,
    lines: {},
    mask: null,
  });
  const open = (room = makeRoom(), onChange = vi.fn()) => {
    const close = openCalibrator({ room, photo: photo(), onChange });
    closers.push(close);
    return { room, onChange, close };
  };

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
  });
  afterEach(() => {
    closers.splice(0).forEach((c) => c());
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('renders the four line rows by name', () => {
    open();
    const names = [...document.querySelectorAll('.cal-line .cal-line-name')].map((n) => n.textContent);
    expect(names).toEqual(['Left wall · ceiling', 'Left wall · floor', 'Right wall · ceiling', 'Right wall · floor']);
  });

  it('clears a set line and reports the change', () => {
    const room = makeRoom();
    room.lines.leftFloor = [{ x: 10, y: 1500 }, { x: 900, y: 1400 }];
    const { onChange } = open(room);
    const row = document.querySelectorAll('.cal-line')[1];
    expect(row.textContent).toContain('set');
    row.querySelector<HTMLButtonElement>('.cal-line-clear')!.click();
    expect(room.lines.leftFloor).toBeUndefined();
    expect(onChange).toHaveBeenCalled();
    expect(row.textContent).toContain('not set');
  });

  it('closes on Escape and restores focus', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    open();
    expect(overlays()).toHaveLength(1);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(overlays()).toHaveLength(0);
    expect(document.activeElement).toBe(opener);
  });

  it('opens only one overlay', () => {
    const a = open();
    const again = openCalibrator({ room: a.room, photo: photo(), onChange: () => {} });
    expect(overlays()).toHaveLength(1);
    expect(again).toBe(a.close);
    again();
    expect(overlays()).toHaveLength(0);
  });

  it('asks for the missing lines with only two set', () => {
    const room = makeRoom();
    room.lines.leftCeiling = [{ x: 100, y: 300 }, { x: 900, y: 400 }];
    room.lines.leftFloor = [{ x: 100, y: 1600 }, { x: 900, y: 1500 }];
    open(room);
    expect(document.querySelector('.cal-status')!.textContent).toContain('Draw both ceiling lines');
  });

  it('reports a calibrated room with the solved lens and floor agreement', () => {
    const room = makeRoom();
    const cam = lookCamera([80, 62, 110], [20, 48, 25], 0.03, 1000, W, H);
    room.lines = projectLines(cam);
    open(room);
    const text = document.querySelector('.cal-status')!.textContent ?? '';
    expect(text).toContain('Calibrated');
    expect(text).toMatch(/Lens solved: \d+\.\d mm/);
    expect(text).toContain('Floor lines agree within');
    expect(text).toContain('Scale from wall height 92 1/2" — check it\'s measured');
    expect(text).not.toContain('Using lens');
  });

  it('says which lens a three-line solve uses', () => {
    const room = makeRoom();
    const cam = lookCamera([80, 62, 110], [20, 48, 25], 0.03, 1000, W, H);
    room.lines = projectLines(cam);
    delete room.lines.rightFloor;
    open(room);
    expect(document.querySelector('.cal-status')!.textContent).toContain('Using lens 14 mm — draw the fourth line for best accuracy');
  });

  it('commits a wall height only on change, not per keystroke', () => {
    const { room, onChange } = open();
    const field = [...document.querySelectorAll<HTMLElement>('.field')].find((f) => f.textContent?.includes('Wall height (floor to ceiling)'))!;
    const input = field.querySelector('input')!;
    for (const v of ['9', '92']) {
      input.value = v;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    expect(onChange).not.toHaveBeenCalled();
    expect(room.wallHeight).toBe(92.5);
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(room.wallHeight).toBe(92);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('puts the measurements above the line rows and gives the baseboard-bottom instruction', () => {
    open();
    const side = document.querySelector('.cal-side')!;
    const fields = side.querySelector('.cal-fields')!;
    const lines = side.querySelector('.cal-lines')!;
    expect(fields.compareDocumentPosition(lines) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(side.querySelector('.cal-instruction')!.textContent).toContain('its bottom edge, not its top');
  });

  it('treats a blank lens as unknown and shows the photo value', () => {
    const { room, onChange } = open();
    const lens = [...document.querySelectorAll<HTMLElement>('.field')].find((f) => f.textContent?.includes('Lens (35 mm equivalent)'))!;
    expect(lens.textContent).toContain('From the photo: 14 mm');
    const input = lens.querySelector('input')!;
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(room.focal35).toBe(14);
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(room.focal35).toBeNull();
    expect(lens.classList.contains('invalid')).toBe(false);
    expect(onChange).toHaveBeenCalled();
  });
});

describe('calibration overlay interaction', () => {
  // Stage box 2592 x 1952 with 16 px padding fits the 2560 x 1920 photo at scale 1, offset 16:
  // canvas point = photo point + 16.
  const OFF = 16;
  const closers: (() => void)[] = [];
  const makeRoom = (): RoomSetup => ({
    photo: { key: 'p1', width: W, height: H },
    wallHeight: 92.5, leftWidth: 144, rightWidth: 94, focal35: 14,
    lines: {}, mask: null,
  });
  const open = (room: RoomSetup) => {
    const onChange = vi.fn();
    const photo = document.createElement('canvas');
    photo.width = W; photo.height = H;
    closers.push(openCalibrator({ room, photo, onChange }));
    return onChange;
  };
  const canvas = () => document.querySelector<HTMLCanvasElement>('.cal-canvas')!;
  const fire = (type: string, x: number, y: number) =>
    canvas().dispatchEvent(new PointerEvent(type, { clientX: x + OFF, clientY: y + OFF, button: 0, pointerId: 1, bubbles: true }));
  const drag = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    fire('pointerdown', from.x, from.y);
    fire('pointermove', (from.x + to.x) / 2, (from.y + to.y) / 2);
    fire('pointermove', to.x, to.y);
    fire('pointerup', to.x, to.y);
  };
  const selectedName = () => document.querySelector('.cal-line.selected .cal-line-name')!.textContent;
  const select = (i: number) => document.querySelectorAll<HTMLElement>('.cal-line')[i].click();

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

  it('draws a new segment for the selected line, saves once and moves to the next unset line', () => {
    const room = makeRoom();
    room.lines.leftFloor = [{ x: 100, y: 1600 }, { x: 900, y: 1500 }];
    const onChange = open(room);
    expect(selectedName()).toBe('Left wall · ceiling');
    drag({ x: 200, y: 300 }, { x: 800, y: 400 });
    expect(room.lines.leftCeiling).toEqual([{ x: 200, y: 300 }, { x: 800, y: 400 }]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(selectedName()).toBe('Right wall · ceiling');
  });

  it('discards a drag shorter than 10 photo px', () => {
    const room = makeRoom();
    const before: Segment = [{ x: 100, y: 300 }, { x: 900, y: 400 }];
    room.lines.leftCeiling = [...before];
    open(room);
    select(0);
    drag({ x: 1500, y: 1000 }, { x: 1506, y: 1004 }); // a new, too-short segment
    expect(room.lines.leftCeiling).toEqual(before);
    select(1); // unset line
    drag({ x: 1500, y: 1000 }, { x: 1505, y: 1000 });
    expect(room.lines.leftFloor).toBeUndefined();
  });

  it('starts the unset selected line at a corner shared with another line', () => {
    const room = makeRoom();
    const P = { x: 1300, y: 500 };
    const left: Segment = [{ x: 300, y: 200 }, { ...P }];
    room.lines.leftCeiling = [left[0], left[1]];
    open(room);
    select(2);
    expect(selectedName()).toBe('Right wall · ceiling');
    drag(P, { x: 2200, y: 300 });
    expect(room.lines.rightCeiling).toEqual([P, { x: 2200, y: 300 }]);
    expect(room.lines.leftCeiling).toEqual(left);
  });

  it('moves the endpoint of a set selected line', () => {
    const room = makeRoom();
    room.lines.rightCeiling = [{ x: 1300, y: 500 }, { x: 2200, y: 300 }];
    room.lines.leftCeiling = [{ x: 300, y: 200 }, { x: 1300, y: 500 }];
    const onChange = open(room);
    select(2);
    drag({ x: 2203, y: 302 }, { x: 2303, y: 352 }); // grab 3,2 px off the handle: the offset is kept
    expect(room.lines.rightCeiling).toEqual([{ x: 1300, y: 500 }, { x: 2300, y: 350 }]);
    expect(room.lines.leftCeiling).toEqual([{ x: 300, y: 200 }, { x: 1300, y: 500 }]);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
