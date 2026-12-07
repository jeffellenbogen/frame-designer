import type { RGBAImage } from './unwarp';

/** An occlusion mask: one byte per pixel, 0 = clear, 255 = foreground (hides frames). */
export interface MaskImage { width: number; height: number; data: Uint8Array }

export const MASK_LONG_EDGE = 1280;

/** The mask's pixel size for a photo: long edge capped at MASK_LONG_EDGE, aspect kept. */
export function maskSize(photo: { width: number; height: number }): { width: number; height: number } {
  const scale = Math.min(1, MASK_LONG_EDGE / Math.max(photo.width, photo.height));
  return { width: Math.max(1, Math.round(photo.width * scale)), height: Math.max(1, Math.round(photo.height * scale)) };
}

export function emptyMask(size: { width: number; height: number }): MaskImage {
  return { width: size.width, height: size.height, data: new Uint8Array(size.width * size.height) };
}

/** Grayscale RGBA for PNG encoding. */
export function maskToRGBA(m: MaskImage): RGBAImage {
  const data = new Uint8ClampedArray(m.width * m.height * 4);
  for (let i = 0; i < m.data.length; i++) {
    const v = m.data[i];
    data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
  }
  return { width: m.width, height: m.height, data };
}

/** Reads the red channel, thresholded at 128. */
export function rgbaToMask(img: RGBAImage): MaskImage {
  const m = emptyMask(img);
  for (let i = 0; i < m.data.length; i++) m.data[i] = img.data[i * 4] >= 128 ? 255 : 0;
  return m;
}

/** Fills a disc of `radius` mask pixels centred on (cx, cy), clipped to the mask. */
export function stampBrush(m: MaskImage, cx: number, cy: number, radius: number, value: 0 | 255): void {
  const x0 = Math.max(0, Math.floor(cx - radius)), x1 = Math.min(m.width - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius)), y1 = Math.min(m.height - 1, Math.ceil(cy + radius));
  const r2 = radius * radius;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy <= r2) m.data[y * m.width + x] = value;
    }
  }
}
