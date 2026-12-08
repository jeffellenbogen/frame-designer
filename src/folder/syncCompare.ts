import type { Project } from '../model/types';
import type { PhotoStore } from '../model/photoStore';
import { projectPhotoKeys } from '../model/projectPhotos';
import type { FileInfo } from './projectFolder';
import { fromFolderJson, planFiles, toFolderJson, type FolderFiles } from './format';
import { sha256 } from './hash';
import type { SyncRecord } from './syncState';
import { slots } from './syncPlan';

/**
 * Comparing a folder project with a browser project by content: both go through the same
 * project.json form, then the stamp (updatedAt) and the selected frame are blanked and every photo
 * reference becomes the hash of its bytes, so file names and photo store keys don't matter.
 */

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** JSON with object keys sorted, so key order never makes two equal projects differ. */
const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    isPlain(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x);

/** The comparable form of a project read from a folder; null when a photo's hash is unknown. */
export function folderContentKey(p: Project, files: FolderFiles, hashOfName: (name: string) => string | undefined): string | null {
  const c = structuredClone(p);
  const hash = (n: string | null): string | null | undefined => (n === null ? null : hashOfName(n));
  if (c.room) {
    const room = hash(files.room);
    const mask = hash(files.outline);
    if (!room || mask === undefined) return null;
    c.room.photo.key = room;
    c.room.mask = mask;
  }
  for (const f of c.frames) {
    const art = hash(files.art[f.id] ?? null);
    if (art === undefined) return null;
    f.art.imageKey = art;
  }
  c.updatedAt = '';
  c.selectedFrameId = null;
  return stable(c);
}

/** The comparable form of a browser project; null when a photo's hash is unknown or it can't be read back. */
export function appContentKey(p: Project, hashOfKey: (key: string) => string | undefined): string | null {
  try {
    const planned = planFiles(p, {});
    const keyOf = new Map(slots(p, planned).map((s) => [s.name, s.key]));
    const { project, files } = fromFolderJson(toFolderJson(p, planned));
    return folderContentKey(project, files, (n) => {
      const k = keyOf.get(n);
      return k === undefined ? undefined : hashOfKey(k);
    });
  } catch {
    return null;
  }
}

/** What adoption needs of a scanned project folder. */
export interface ScannedFolder { dir: string; infos: FileInfo[]; jsonHash: string; project: Project; files: FolderFiles }

/**
 * When the disk and browser versions hold the same project (ignoring updatedAt, the selected frame,
 * file names and photo keys), the record that makes them in sync; otherwise null.
 */
export async function adoption(
  photos: PhotoStore, s: ScannedFolder, hashes: Map<string, { hash: string }>, app: Project, rec?: SyncRecord,
): Promise<SyncRecord | null> {
  const disk = folderContentKey(s.project, s.files, (n) => hashes.get(n)?.hash);
  if (disk === null) return null;
  const byKey = new Map<string, string>();
  for (const e of Object.values(rec?.files ?? {})) byKey.set(e.key, e.hash);
  for (const k of projectPhotoKeys(app)) {
    if (byKey.has(k)) continue;
    const b = await photos.get(k);
    if (!b) return null;
    byKey.set(k, await sha256(b));
  }
  if (appContentKey(app, (k) => byKey.get(k)) !== disk) return null;
  // Equal content: each disk file holds the bytes of the app's key in the same slot.
  const keyOf = new Map<string, string>();
  if (app.room && s.files.room) keyOf.set(s.files.room, app.room.photo.key);
  if (app.room?.mask && s.files.outline) keyOf.set(s.files.outline, app.room.mask);
  for (const f of app.frames) {
    const n = s.files.art[f.id];
    if (n && f.art.imageKey) keyOf.set(n, f.art.imageKey);
  }
  const out: SyncRecord = { dir: s.dir, updatedAt: app.updatedAt, jsonHash: s.jsonHash, files: {} };
  for (const [n, key] of keyOf) {
    const info = s.infos.find((i) => i.name === n);
    const h = hashes.get(n);
    if (!info || !h) return null;
    out.files[n] = { hash: h.hash, key, size: info.size, lastModified: info.lastModified };
  }
  return out;
}
