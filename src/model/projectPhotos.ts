import type { Project } from './types';
import type { PhotoStore } from './photoStore';

/** Decodes a `data:` URL into a Blob. */
export function dataUrlToBlob(url: string): Blob {
  const comma = url.indexOf(',');
  const head = url.slice(5, comma), body = url.slice(comma + 1);
  const type = head.split(';')[0];
  if (!head.endsWith(';base64')) return new Blob([decodeURIComponent(body)], { type });
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** Every photo key a project uses: room photo, outline mask, frame artwork. No nulls, no duplicates. */
export function projectPhotoKeys(p: Project): string[] {
  const keys = new Set<string>();
  if (p.room?.photo.key) keys.add(p.room.photo.key);
  if (p.room?.mask) keys.add(p.room.mask);
  for (const f of p.frames ?? []) if (f.art?.imageKey) keys.add(f.art.imageKey);
  return [...keys];
}

/**
 * Schema v1 stored artwork as data URLs inside the project. Moves each into the photo store under
 * `art.imageKey` and marks the project v2. Returns true when the project changed.
 */
export async function migrateArtImages(p: Project, photos: PhotoStore): Promise<boolean> {
  let changed = (p.schemaVersion as number) !== 2;
  for (const f of p.frames ?? []) {
    const art = f.art as Record<string, unknown>;
    if ('imageDataUrl' in art) {
      const url = art.imageDataUrl;
      delete art.imageDataUrl;
      let key: string | null = null;
      if (typeof url === 'string') {
        try { key = await photos.put(dataUrlToBlob(url)); } catch { /* unreadable image: dropped */ }
      }
      art.imageKey = key;
      changed = true;
    } else if (art.imageKey === undefined) {
      art.imageKey = null;
      changed = true;
    }
  }
  p.schemaVersion = 2;
  return changed;
}
