// Reads EXIF FocalLengthIn35mmFilm (tag 0xA405) from JPEG bytes. Returns null
// for anything missing, malformed or truncated.
export function readFocal35(bytes: ArrayBuffer): number | null {
  try {
    const v = new DataView(bytes);
    if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return null;
    let pos = 2;
    while (pos + 4 <= v.byteLength) {
      if (v.getUint8(pos) !== 0xff) return null;
      const marker = v.getUint8(pos + 1);
      if (marker === 0xff) { pos++; continue; }
      if (marker === 0xda || marker === 0xd9) return null;
      const len = v.getUint16(pos + 2);
      if (marker === 0xe1 && len >= 8 && v.getUint32(pos + 4) === 0x45786966 && v.getUint16(pos + 8) === 0) {
        return readTiff(v, pos + 10, Math.min(pos + 2 + len, v.byteLength));
      }
      pos += 2 + len;
    }
  } catch { /* out-of-range read: treat as no EXIF */ }
  return null;
}

function readTiff(v: DataView, base: number, end: number): number | null {
  if (base + 8 > end) return null;
  const order = v.getUint16(base);
  const le = order === 0x4949;
  if (!le && order !== 0x4d4d) return null;
  if (v.getUint16(base + 2, le) !== 42) return null;
  const find = (ifd: number, tag: number): number | null => {
    let p = base + ifd;
    if (p + 2 > end) return null;
    const n = v.getUint16(p, le);
    p += 2;
    for (let i = 0; i < n; i++, p += 12) {
      if (p + 12 > end) return null;
      if (v.getUint16(p, le) !== tag) continue;
      const type = v.getUint16(p + 2, le);
      return type === 3 ? v.getUint16(p + 8, le) : type === 4 ? v.getUint32(p + 8, le) : null;
    }
    return null;
  };
  const exifIfd = find(v.getUint32(base + 4, le), 0x8769);
  if (exifIfd === null) return null;
  const f = find(exifIfd, 0xa405);
  return f && f > 0 ? f : null;
}
