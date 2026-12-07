import { describe, expect, it } from 'vitest';
import { readFocal35 } from '../src/model/exif';

function jpegWithExif(little: boolean, focal: number): ArrayBuffer {
  const tiff: number[] = [];
  const u16 = (v: number) => (little ? [v & 255, v >> 8] : [v >> 8, v & 255]);
  const u32 = (v: number) => (little ? [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24] : [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255]);
  tiff.push(...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8));
  // IFD0 at 8: one entry 0x8769 LONG -> Exif IFD at 26
  tiff.push(...u16(1), ...u16(0x8769), ...u16(4), ...u32(1), ...u32(26), ...u32(0));
  // Exif IFD at 26: one entry 0xA405 SHORT
  tiff.push(...u16(1), ...u16(0xa405), ...u16(3), ...u32(1), ...u16(focal), 0, 0, ...u32(0));
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = body.length + 2;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, ...body, 0xff, 0xd9]).buffer;
}

describe('readFocal35', () => {
  it('reads little-endian', () => expect(readFocal35(jpegWithExif(true, 14))).toBe(14));
  it('reads big-endian', () => expect(readFocal35(jpegWithExif(false, 14))).toBe(14));
  it('returns null without EXIF', () => {
    expect(readFocal35(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer)).toBeNull();
  });
  it('returns null for truncated bytes without throwing', () => {
    const full = jpegWithExif(true, 14);
    for (const n of [0, 1, 3, 12, 30, 40]) expect(readFocal35(full.slice(0, n))).toBeNull();
  });
  it('returns null for a PNG', () => {
    expect(readFocal35(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).buffer)).toBeNull();
  });
});
