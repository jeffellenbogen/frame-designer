import { readFocal35 } from '../model/exif';

export const MAX_PHOTO_EDGE = 2560;

export interface LoadedPhoto { blob: Blob; width: number; height: number; focal35: number | null }

const DECODE_ERROR =
  "Couldn't read this photo. Use a JPEG or PNG — on iPhone, set Camera → Formats → Most Compatible, or share it as JPEG.";

function readBytes(file: Blob): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(file);
  });
}

// Decodes (applying EXIF orientation), downsizes so the long edge is at most
// MAX_PHOTO_EDGE, and re-encodes as JPEG.
export async function loadRoomPhoto(file: File): Promise<LoadedPhoto> {
  let focal35: number | null = null;
  let bitmap: ImageBitmap;
  try {
    focal35 = readFocal35(await readBytes(file));
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(DECODE_ERROR);
  }
  try {
    const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(DECODE_ERROR);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) throw new Error(DECODE_ERROR);
    return { blob, width, height, focal35 };
  } finally {
    bitmap.close();
  }
}

export async function photoToCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(DECODE_ERROR);
    ctx.drawImage(bitmap, 0, 0);
    return canvas;
  } finally {
    bitmap.close();
  }
}
