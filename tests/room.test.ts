import { describe, it, expect } from 'vitest';
import { defaultRoom, sanitizeRoom, roomWallOf, ROOM_LINE_IDS } from '../src/model/room';
import { defaultFrame } from '../src/model/defaults';
import type { RoomSetup } from '../src/model/types';

const photo = { key: 'k1', width: 4000, height: 3000 };
const seg = [{ x: 1, y: 2 }, { x: 3, y: 4 }];
const valid = (): RoomSetup => ({
  photo: { ...photo }, wallHeight: 96, leftWidth: 120, rightWidth: 100, focal35: 26,
  lines: { leftCeiling: [{ x: 1, y: 2 }, { x: 3, y: 4 }], rightFloor: [{ x: 5, y: 6 }, { x: 7, y: 8 }] },
  mask: null,
});

describe('defaultRoom', () => {
  it('uses wall size for both walls and starts with no lines', () => {
    const r = defaultRoom(photo, 28, { width: 144, height: 96 });
    expect(r).toEqual({ photo, wallHeight: 96, leftWidth: 144, rightWidth: 144, focal35: 28, lines: {}, mask: null });
  });
  it('lists line ids in order', () => {
    expect(ROOM_LINE_IDS).toEqual(['leftCeiling', 'leftFloor', 'rightCeiling', 'rightFloor']);
  });
});

describe('sanitizeRoom', () => {
  it('rejects null, empty, missing key, bad photo width', () => {
    expect(sanitizeRoom(null)).toBeNull();
    expect(sanitizeRoom({})).toBeNull();
    expect(sanitizeRoom({ ...valid(), photo: { width: 10, height: 10 } })).toBeNull();
    expect(sanitizeRoom({ ...valid(), photo: { key: 'k', width: 0, height: 10 } })).toBeNull();
  });
  it('passes a valid room unchanged', () => {
    expect(sanitizeRoom(valid())).toEqual(valid());
  });
  it('drops bad lines and keeps the rest', () => {
    const raw = {
      ...valid(),
      lines: {
        leftCeiling: [{ x: NaN, y: 1 }, { x: 2, y: 2 }],
        leftFloor: [{ x: 1, y: 1 }],
        bogus: seg,
        rightCeiling: seg,
        rightFloor: [{ x: 5, y: 6 }, { x: 7, y: 8 }],
      },
    };
    expect(sanitizeRoom(raw)!.lines).toEqual({ rightCeiling: seg, rightFloor: [{ x: 5, y: 6 }, { x: 7, y: 8 }] });
  });
  it('rejects non-positive or non-finite dimensions', () => {
    for (const k of ['wallHeight', 'leftWidth', 'rightWidth'] as const) {
      expect(sanitizeRoom({ ...valid(), [k]: 0 })).toBeNull();
      expect(sanitizeRoom({ ...valid(), [k]: -5 })).toBeNull();
      expect(sanitizeRoom({ ...valid(), [k]: Infinity })).toBeNull();
      expect(sanitizeRoom({ ...valid(), [k]: 'x' })).toBeNull();
    }
  });
  it('gives a room without a mask key (v0.2.0) mask null', () => {
    const { mask: _omit, ...old } = valid();
    expect(sanitizeRoom(old)!.mask).toBeNull();
  });
  it('keeps a string mask key and nulls anything else', () => {
    expect(sanitizeRoom({ ...valid(), mask: 'm1' })!.mask).toBe('m1');
    expect(sanitizeRoom({ ...valid(), mask: 5 })!.mask).toBeNull();
  });
  it('nulls a bad focal35 but keeps the room', () => {
    expect(sanitizeRoom({ ...valid(), focal35: 0 })!.focal35).toBeNull();
    expect(sanitizeRoom({ ...valid(), focal35: 'wide' })!.focal35).toBeNull();
    expect(sanitizeRoom({ ...valid(), focal35: undefined })!.focal35).toBeNull();
  });
});

describe('roomWallOf', () => {
  it('maps walls', () => {
    const f = defaultFrame();
    const w = (wall: 'main' | 'left' | 'right') => roomWallOf({ ...f, placement: { ...f.placement, wall } });
    expect(w('main')).toBe('right');
    expect(w('left')).toBe('left');
    expect(w('right')).toBe('right');
  });
});
