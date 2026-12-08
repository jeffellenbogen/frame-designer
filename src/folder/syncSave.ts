import type { Project } from '../model/types';
import type { PhotoStore } from '../model/photoStore';
import { projectPhotoKeys } from '../model/projectPhotos';
import type { FileInfo, ProjectFolder } from './projectFolder';
import { planFiles, safeName, toFolderJson, uniqueName } from './format';
import { sha256 } from './hash';
import { readSync, type SyncRecord } from './syncState';
import { JSON_FILE, jsonName, readText, slots, typeOfName } from './syncPlan';

type FileRec = SyncRecord['files'][string];

/** A file's hash, reusing the recorded one when size and lastModified are unchanged. */
export async function hashFile(folder: ProjectFolder, dir: string, info: FileInfo, rec?: FileRec): Promise<{ hash: string; blob?: Blob }> {
  if (rec && rec.size === info.size && rec.lastModified === info.lastModified) return { hash: rec.hash };
  const blob = await folder.read(dir, info.name);
  if (!blob) throw new Error(`Could not read ${dir}/${info.name}`);
  return { hash: await sha256(blob), blob };
}

/**
 * The folder save of the sync engine. `live` throws once the engine is stale; `record` stores the sync
 * record (and refuses once the engine is stale). `folder` is the unguarded folder: a save checks `live`
 * once, before its first change, and then finishes, so a stop never leaves project.json naming a photo
 * that was retired but not yet replaced. Only its record is refused.
 */
export function createSaver(folder: ProjectFolder, photos: PhotoStore, record: (id: string, rec: SyncRecord) => void, live: () => void) {
  /**
   * Writes the browser copy `p` to its folder. Returns false, writing nothing, when the project is
   * missing, its folder is gone, or anything in it changed on disk since the last sync (the next
   * syncAll handles those). With `fresh`, any record is ignored and a new folder is made.
   */
  return async function doSave(p: Project, fresh = false): Promise<boolean> {
    const rec = fresh ? undefined : readSync()[p.id];
    if (rec?.missing) return false;
    const dirs = await folder.listDirs();
    let dir: string;
    let infos: FileInfo[] = [];
    if (rec) {
      if (!dirs.includes(rec.dir)) return false;
      infos = await folder.listFiles(rec.dir);
      const onDisk = infos.some((i) => i.name === JSON_FILE) ? await folder.read(rec.dir, JSON_FILE) : null;
      if (!onDisk || (await sha256(onDisk)) !== rec.jsonHash) return false;
      for (const [name, e] of Object.entries(rec.files)) {
        const info = infos.find((i) => i.name === name);
        if (info && (await hashFile(folder, rec.dir, info, e)).hash !== e.hash) return false;
      }
      // Only a renamed project renames its folder; a folder renamed in Finder keeps its name.
      if (jsonName(await readText(onDisk)) === p.name) dir = rec.dir;
      else {
        const target = uniqueName(safeName(p.name), new Set(dirs.filter((d) => d !== rec.dir)));
        dir = target.toLowerCase() === rec.dir.toLowerCase() ? rec.dir : target;
      }
      if (dir !== rec.dir) {
        live(); // the first change: from here the save runs to the end
        await folder.renameDir(rec.dir, dir);
      }
    } else {
      dir = uniqueName(safeName(p.name), new Set(dirs)); // never an existing folder: this call makes it
    }
    const recFiles = rec?.files ?? {};
    const present = new Set(infos.map((i) => i.name));

    // Types for naming: from the recorded file when the key is already on disk, else from the stored photo.
    const types: Record<string, string> = {};
    const blobs = new Map<string, Blob>();
    for (const k of projectPhotoKeys(p)) {
      const known = Object.keys(recFiles).find((n) => recFiles[n].key === k && present.has(n));
      if (known) { types[k] = typeOfName(known); continue; }
      const b = await photos.get(k);
      if (b) { blobs.set(k, b); types[k] = b.type; }
    }
    const files = planFiles(p, types);
    const want = slots(p, files);
    const toWrite = want.filter((w) => !(recFiles[w.name]?.key === w.key && present.has(w.name)));
    // Every file to write needs its bytes before anything moves: the photo store, else the recorded file on disk.
    for (const w of toWrite) {
      if (blobs.has(w.key)) continue;
      let b = await photos.get(w.key);
      const known = Object.keys(recFiles).find((n) => recFiles[n].key === w.key && present.has(n));
      if (!b && known) {
        // Into memory first: the disk file may be retired below, which can make a File unreadable.
        const f = await folder.read(dir, known);
        if (f) b = new Blob([await f.arrayBuffer()], { type: f.type });
      }
      if (b) blobs.set(w.key, b);
    }
    // A slot with no bytes anywhere is left out rather than pointing at a file that doesn't exist.
    const dropped = new Set(want.filter((w) => !blobs.has(w.key) && toWrite.includes(w)).map((w) => w.name));
    if (dropped.size > 0) {
      if (files.room && dropped.has(files.room)) files.room = null;
      if (files.outline && dropped.has(files.outline)) files.outline = null;
      for (const [fid, n] of Object.entries(files.art)) if (dropped.has(n)) delete files.art[fid];
    }
    const kept = want.filter((w) => !dropped.has(w.name));
    const keptNames = new Set(kept.map((w) => w.name));
    const writes = toWrite.filter((w) => !dropped.has(w.name));

    // Old or replaced files go to Deleted projects first; write never lands on an existing photo file.
    live(); // before the first change (no-op when the rename above already checked)
    const retire = new Set<string>();
    for (const w of writes) if (present.has(w.name)) retire.add(w.name);
    for (const n of Object.keys(recFiles)) if (!keptNames.has(n) && present.has(n)) retire.add(n);
    for (const n of retire) await folder.retire(dir, n);

    const hashes = new Map<string, string>();
    const json = toFolderJson(p, files);
    try {
      for (const w of writes) {
        const b = blobs.get(w.key)!;
        await folder.write(dir, w.name, b);
        hashes.set(w.name, await sha256(b));
      }
      await folder.write(dir, JSON_FILE, json);
    } catch (e) {
      // A new folder this call made and left empty isn't an owner file: take it away so its name stays free.
      if (!rec) {
        try { await folder.removeEmptyDir(dir); } catch { /* not empty, or unreachable: leave it */ }
      }
      throw e;
    }

    const after = await folder.listFiles(dir);
    const out: SyncRecord = { dir, updatedAt: p.updatedAt, jsonHash: await sha256(json), files: {} };
    for (const w of kept) {
      const m = after.find((i) => i.name === w.name);
      if (m) out.files[w.name] = { hash: hashes.get(w.name) ?? recFiles[w.name].hash, key: w.key, size: m.size, lastModified: m.lastModified };
    }
    record(p.id, out);
    return true;
  };
}
