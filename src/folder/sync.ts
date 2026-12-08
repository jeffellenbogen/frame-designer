import type { Project } from '../model/types';
import type { PhotoStore } from '../model/photoStore';
import type { createStore } from '../model/store';
import { projectPhotoKeys } from '../model/projectPhotos';
import type { FileInfo, ProjectFolder } from './projectFolder';
import { fromFolderJson, planFiles, safeName, toFolderJson, uniqueName, type FolderFiles } from './format';
import { sha256 } from './hash';
import { readSync, setRecord, type SyncRecord } from './syncState';
import { JSON_FILE, conflictName, jsonId, jsonName, readText, referencedFiles, slots, typeOfName, withNewId } from './syncPlan';

type Store = ReturnType<typeof createStore>;

export interface SyncDeps {
  folder: ProjectFolder; store: Store; photos: PhotoStore; now?: () => Date;
  /** Browser projects syncAll leaves out of the folder while they have no record (the owner declined the copy). */
  skip?: (id: string) => boolean;
}
export interface SyncReport {
  ok: boolean; imported: string[]; updated: string[]; written: string[];
  /** Ids whose disk version won a both-changed scan; the app version was kept as a conflict copy. */
  conflicts: string[];
  /** Every project currently missing from the folder. */
  missing: string[];
}

type FileRec = SyncRecord['files'][string];

/** A project folder as read during a scan. */
interface Scan {
  dir: string; infos: FileInfo[]; jsonHash: string; text: string;
  project: Project; files: FolderFiles; hasId: boolean;
  /** Set when this folder is given a new id: the project.json text to write back. */
  newText?: string;
}
/** Where a referenced photo file's bytes come from on import: a key the photo store already has, or the file. */
interface Source { name: string; key?: string; blob?: Blob; hash: string; info?: FileInfo }

type Action =
  | { kind: 'none'; id: string; rec: SyncRecord; changed: boolean }
  | { kind: 'write'; id: string; rec?: SyncRecord }
  | { kind: 'import' | 'update' | 'conflict'; id: string; scan: Scan; sources: Source[]; rec?: SyncRecord;
      /** The browser copy's updatedAt when the scan read it (null: none). */
      seen: string | null }
  | { kind: 'missing'; id: string; rec: SyncRecord }
  | { kind: 'drop'; id: string };

export function createFolderSync(deps: SyncDeps) {
  const { folder, store, photos } = deps;
  const now = deps.now ?? (() => new Date());

  let chain: Promise<unknown> = Promise.resolve();
  /** Runs folder operations one at a time; a failure doesn't stop the ones queued after it. */
  function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = chain.then(fn);
    chain = run.catch(() => undefined);
    return run;
  }

  /** A file's hash, reusing the recorded one when size and lastModified are unchanged. */
  async function hashFile(dir: string, info: FileInfo, rec?: FileRec): Promise<{ hash: string; blob?: Blob }> {
    if (rec && rec.size === info.size && rec.lastModified === info.lastModified) return { hash: rec.hash };
    const blob = await folder.read(dir, info.name);
    if (!blob) throw new Error(`Could not read ${dir}/${info.name}`);
    return { hash: await sha256(blob), blob };
  }

  /**
   * Writes the browser copy `p` to its folder. Returns false, writing nothing, when the project is
   * missing, its folder is gone, or anything in it changed on disk since the last sync (the next
   * syncAll handles those). With `fresh`, any record is ignored and a new folder is made.
   */
  async function doSave(p: Project, fresh = false): Promise<boolean> {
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
        if (info && (await hashFile(rec.dir, info, e)).hash !== e.hash) return false;
      }
      // Only a renamed project renames its folder; a folder renamed in Finder keeps its name.
      if (jsonName(await readText(onDisk)) === p.name) dir = rec.dir;
      else {
        const target = uniqueName(safeName(p.name), new Set(dirs.filter((d) => d !== rec.dir)));
        dir = target.toLowerCase() === rec.dir.toLowerCase() ? rec.dir : target;
      }
      if (dir !== rec.dir) await folder.renameDir(rec.dir, dir);
    } else {
      dir = uniqueName(safeName(p.name), new Set(dirs));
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
    const retire = new Set<string>();
    for (const w of writes) if (present.has(w.name)) retire.add(w.name);
    for (const n of Object.keys(recFiles)) if (!keptNames.has(n) && present.has(n)) retire.add(n);
    for (const n of retire) await folder.retire(dir, n);

    const hashes = new Map<string, string>();
    for (const w of writes) {
      const b = blobs.get(w.key)!;
      await folder.write(dir, w.name, b);
      hashes.set(w.name, await sha256(b));
    }
    const json = toFolderJson(p, files);
    await folder.write(dir, JSON_FILE, json);

    const after = await folder.listFiles(dir);
    const out: SyncRecord = { dir, updatedAt: p.updatedAt, jsonHash: await sha256(json), files: {} };
    for (const w of kept) {
      const m = after.find((i) => i.name === w.name);
      if (m) out.files[w.name] = { hash: hashes.get(w.name) ?? recFiles[w.name].hash, key: w.key, size: m.size, lastModified: m.lastModified };
    }
    setRecord(p.id, out);
    return true;
  }

  /**
   * Puts the scan's photos into the photo store, then saves the project to the browser copy and records it.
   * Just before that save (no await in between), the browser copy is checked: if this is a conflict, or the
   * copy changed since the scan saw it (`seen`), the current app version is first kept as a conflict copy,
   * which is returned.
   */
  async function importScan(scan: Scan, sources: Source[], rec: SyncRecord | undefined, conflict: boolean, seen: string | null): Promise<Project | null> {
    if (scan.newText !== undefined) await folder.write(scan.dir, JSON_FILE, scan.newText);
    const keys = new Map<string, string>();
    for (const s of sources) keys.set(s.name, s.key ?? (await photos.put(s.blob!)));
    const p = structuredClone(scan.project);
    if (p.room) {
      p.room.photo.key = keys.get(scan.files.room!)!;
      p.room.mask = scan.files.outline ? (keys.get(scan.files.outline) ?? null) : null;
    }
    for (const f of p.frames) {
      const n = scan.files.art[f.id];
      f.art.imageKey = n ? (keys.get(n) ?? null) : null;
    }
    const app = store.load(p.id);
    let copy: Project | null = null;
    if (app && (conflict || app.updatedAt !== seen)) {
      copy = { ...structuredClone(app), id: crypto.randomUUID(), name: conflictName(app.name, now()) };
      if (!store.save(copy).ok) throw new Error("Couldn't keep the app version as a conflict copy.");
    }
    const r = store.save(p);
    if (!r.ok) throw new Error("Couldn't save the project from the folder to the browser.");
    const out: SyncRecord = {
      dir: scan.dir, updatedAt: p.updatedAt, files: {},
      jsonHash: scan.newText !== undefined ? await sha256(scan.newText) : scan.jsonHash,
    };
    for (const s of sources) {
      const key = keys.get(s.name)!;
      out.files[s.name] = s.info
        ? { hash: s.hash, key, size: s.info.size, lastModified: s.info.lastModified }
        : { ...rec!.files[s.name], key };
    }
    setRecord(p.id, out);
    return copy;
  }

  /** Reads the whole folder and decides what to do, changing nothing. Throws on any folder error. */
  async function readPlan(): Promise<Action[]> {
    const records = readSync();
    const dirs = (await folder.listDirs()).sort();
    const stored = new Set(await photos.keys());
    const scans: Scan[] = [];
    const broken = new Set<string>();
    for (const dir of dirs) {
      const infos = await folder.listFiles(dir);
      if (!infos.some((i) => i.name === JSON_FILE)) continue;
      const blob = await folder.read(dir, JSON_FILE);
      if (!blob) continue;
      const text = await readText(blob);
      try {
        const { project, files } = fromFolderJson(text);
        scans.push({ dir, infos, text, project, files, jsonHash: await sha256(blob), hasId: jsonId(text) !== null });
      } catch {
        broken.add(dir); // a broken project.json is left alone
      }
    }

    // Identity: the folder matching the record keeps a shared id; the others (and any without an id) get new ones.
    const byId = new Map<string, Scan>();
    const fresh = new Set<Scan>();
    const giveNewId = (s: Scan) => {
      const id = crypto.randomUUID();
      s.project.id = id;
      s.newText = withNewId(s.text, id);
      byId.set(id, s);
      fresh.add(s);
    };
    const groups = new Map<string, Scan[]>();
    for (const s of scans) {
      if (!s.hasId) continue;
      groups.set(s.project.id, [...(groups.get(s.project.id) ?? []), s]);
    }
    for (const [id, group] of groups) {
      const keeper = group.find((s) => s.dir === records[id]?.dir) ?? group[0];
      byId.set(id, keeper);
      for (const s of group) if (s !== keeper) giveNewId(s);
    }
    for (const s of scans) if (!s.hasId) giveNewId(s);

    const actions: Action[] = [];
    for (const [id, s] of byId) {
      const rec = fresh.has(s) ? undefined : records[id];
      const browser = fresh.has(s) ? null : store.load(id);
      const hashes = new Map<string, { hash: string; blob?: Blob }>();
      for (const name of referencedFiles(s.files)) {
        const info = s.infos.find((i) => i.name === name);
        if (info) hashes.set(name, await hashFile(s.dir, info, rec?.files[name]));
      }
      let kind: 'none' | 'write' | 'import' | 'update' | 'conflict';
      if (!browser) kind = 'import';
      else if (!rec) kind = s.project.updatedAt === browser.updatedAt ? 'update' : 'conflict';
      else {
        const diskChanged = s.jsonHash !== rec.jsonHash || [...hashes].some(([n, h]) => h.hash !== rec.files[n]?.hash);
        const appChanged = browser.updatedAt !== rec.updatedAt;
        kind = diskChanged ? (appChanged ? 'conflict' : 'update') : appChanged ? 'write' : 'none';
      }
      const relinked = rec ? { ...rec, dir: s.dir, missing: undefined } : undefined;
      if (kind === 'none') {
        // Refresh sizes and dates of files whose content was confirmed unchanged, for the fast path next time.
        const files = { ...rec!.files };
        for (const [n, h] of hashes) {
          const info = s.infos.find((i) => i.name === n)!;
          if (h.blob) files[n] = { ...files[n], size: info.size, lastModified: info.lastModified };
        }
        const changed = rec!.dir !== s.dir || !!rec!.missing || [...hashes.values()].some((h) => h.blob);
        actions.push({ kind, id, rec: { ...relinked!, files }, changed });
        continue;
      }
      if (kind === 'write') { actions.push({ kind, id, rec: relinked }); continue; }
      // Imports: reuse a stored key for an unchanged (or vanished) recorded file, else read the file.
      const sources: Source[] = [];
      let readable = !(s.project.room && !s.files.room);
      for (const name of referencedFiles(s.files)) {
        const h = hashes.get(name);
        const e = rec?.files[name];
        const info = s.infos.find((i) => i.name === name);
        if (e && stored.has(e.key) && (!h || h.hash === e.hash)) { sources.push({ name, key: e.key, hash: e.hash, info }); continue; }
        const blob = h ? (h.blob ?? (await folder.read(s.dir, name))) : null;
        if (!h || !blob) { readable = false; break; }
        sources.push({ name, blob, hash: h.hash, info });
      }
      if (readable) actions.push({ kind, id, scan: s, sources, rec, seen: browser?.updatedAt ?? null });
    }

    for (const [id, rec] of Object.entries(records)) {
      if (byId.has(id) || broken.has(rec.dir)) continue;
      actions.push(store.load(id) ? { kind: 'missing', id, rec } : { kind: 'drop', id });
    }
    for (const s of store.list()) {
      if (!records[s.id] && !byId.has(s.id) && !deps.skip?.(s.id)) actions.push({ kind: 'write', id: s.id });
    }
    return actions;
  }

  async function syncAll(): Promise<SyncReport> {
    const report: SyncReport = { ok: true, imported: [], updated: [], written: [], conflicts: [], missing: [] };
    let actions: Action[];
    try {
      actions = await readPlan();
    } catch {
      return { ...report, ok: false };
    }
    try {
      for (const a of actions) {
        switch (a.kind) {
          case 'none':
            if (a.changed) setRecord(a.id, a.rec);
            break;
          case 'write': {
            if (a.rec) setRecord(a.id, a.rec);
            const p = store.load(a.id);
            if (p && (await doSave(p))) report.written.push(a.id);
            break;
          }
          case 'import':
          case 'update':
          case 'conflict': {
            const copy = await importScan(a.scan, a.sources, a.rec, a.kind === 'conflict', a.seen);
            if (!copy) {
              (a.kind === 'import' ? report.imported : report.updated).push(a.id);
              break;
            }
            report.conflicts.push(a.id);
            if (await doSave(copy)) report.written.push(copy.id);
            break;
          }
          case 'missing':
            if (!a.rec.missing) setRecord(a.id, { ...a.rec, missing: true });
            break;
          case 'drop':
            setRecord(a.id, null);
            break;
        }
      }
    } catch {
      report.ok = false;
    }
    report.missing = Object.entries(readSync()).filter(([, r]) => r.missing).map(([id]) => id);
    return report;
  }

  async function idsOnDisk(): Promise<Set<string>> {
    const ids = new Set<string>();
    for (const dir of await folder.listDirs()) {
      const b = await folder.read(dir, JSON_FILE);
      const id = b ? jsonId(await readText(b)) : null;
      if (id) ids.add(id);
    }
    return ids;
  }

  return {
    syncAll: () => enqueue(syncAll),
    /** Queues a folder save; it writes the browser copy only if it still matches p. */
    save(p: Project): Promise<void> {
      const snap = structuredClone(p);
      return enqueue(async () => {
        // A scan that ran first may have replaced the browser copy (keeping these edits as a conflict
        // copy); then this save is stale and must not write over the disk version it took.
        const cur = store.load(snap.id);
        if (!cur || cur.updatedAt !== snap.updatedAt) return;
        await doSave(cur);
      });
    },
    remove(id: string): Promise<void> {
      return enqueue(async () => {
        const rec = readSync()[id];
        if (!rec) return;
        if (!rec.missing && (await folder.listDirs()).includes(rec.dir)) {
          const b = await folder.read(rec.dir, JSON_FILE);
          const owner = b ? jsonId(await readText(b)) : null;
          // Only retire the folder if it isn't now another project's.
          if (owner === null || owner === id) await folder.retire(rec.dir);
        }
        setRecord(id, null);
      });
    },
    putBack(id: string): Promise<void> {
      return enqueue(async () => {
        const p = store.load(id);
        if (!p) throw new Error('Project not found');
        await doSave(p, true);
      });
    },
    forget(id: string): void {
      setRecord(id, null);
    },
    copyAll(): Promise<number> {
      return enqueue(async () => {
        const records = readSync();
        const onDisk = await idsOnDisk(); // already in the folder: left for syncAll, never duplicated
        let n = 0;
        for (const s of store.list()) {
          if (records[s.id] || onDisk.has(s.id)) continue;
          const p = store.load(s.id);
          if (p && (await doSave(p))) n++;
        }
        return n;
      });
    },
  };
}
