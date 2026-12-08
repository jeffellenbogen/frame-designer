import type { Project } from '../model/types';
import type { PhotoStore } from '../model/photoStore';
import type { createStore } from '../model/store';
import type { FileInfo, ProjectFolder } from './projectFolder';
import { fromFolderJson, type FolderFiles } from './format';
import { sha256 } from './hash';
import { readSync, setRecord, type SyncRecord } from './syncState';
import { JSON_FILE, SyncStopped, conflictName, jsonId, jsonName, readText, referencedFiles, withNewId } from './syncPlan';
import { createSaver, hashFile } from './syncSave';
import { adoption } from './syncCompare';

export { SyncStopped };

type Store = ReturnType<typeof createStore>;

export interface SyncDeps {
  folder: ProjectFolder; store: Store; photos: PhotoStore; now?: () => Date;
  /** Browser projects syncAll leaves out of the folder while they have no record (the owner declined the copy). */
  skip?: (id: string) => boolean;
  /**
   * False once this engine is stale (the folder was changed or disconnected). Checked when each job
   * starts and before every folder write, retire, rename or folder removal, every browser save and
   * every sync record change; the job then rejects with SyncStopped, changing nothing more.
   */
  alive?: () => boolean;
}
/** A project syncAll left alone this time; at least one field is set. */
export interface SkippedProject {
  /** The project's folder, when it has one. */
  dir?: string;
  /** The project id, when known (a folder whose project.json couldn't be read has none). */
  id?: string;
  /** The project name, when known. */
  name?: string;
  /** What failed: reading its files (or a broken project.json), or writing it to the folder. */
  reason: 'read' | 'write';
}
export interface SyncReport {
  /** False only when the folder itself couldn't be read; then nothing was changed. */
  ok: boolean; imported: string[]; updated: string[]; written: string[];
  /** Ids whose disk version won a both-changed scan; the app version was kept as a conflict copy. */
  conflicts: string[];
  /** For each conflict: the id it was kept for (`of`, as in `conflicts`) and the conflict copy's new id. */
  conflictCopies: { of: string; copy: string }[];
  /**
   * Projects left untouched because their files couldn't be read or written (or their project.json
   * is broken, or a photo it names is missing); everything else still synced.
   */
  skipped: SkippedProject[];
  /** Every project currently missing from the folder. */
  missing: string[];
}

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
  | { kind: 'none' | 'adopt'; id: string; rec: SyncRecord; changed: boolean }
  | { kind: 'write'; id: string; rec?: SyncRecord }
  | { kind: 'import' | 'update' | 'conflict'; id: string; scan: Scan; sources: Source[]; rec?: SyncRecord;
      /** The browser copy's updatedAt when the scan read it (null: none). */
      seen: string | null }
  | { kind: 'missing'; id: string; rec: SyncRecord }
  | { kind: 'drop'; id: string };

/** Drops unset fields so a report entry only carries what is known. */
const skipEntry = (dir?: string, id?: string | null, name?: string | null, reason: 'read' | 'write' = 'read'): SkippedProject => ({
  ...(dir ? { dir } : {}), ...(id ? { id } : {}), ...(name != null ? { name } : {}), reason,
});

export function createFolderSync(deps: SyncDeps) {
  const { store, photos } = deps;
  const raw = deps.folder;
  const now = deps.now ?? (() => new Date());
  /** Throws SyncStopped once this engine is stale. */
  const live = (): void => {
    if (deps.alive && !deps.alive()) throw new SyncStopped();
  };
  /** The folder, with every change refused once the engine is stale. Calls go to deps.folder each time. */
  const folder: ProjectFolder = {
    get name() { return raw.name; },
    listDirs: () => raw.listDirs(),
    listFiles: (dir) => raw.listFiles(dir),
    read: (dir, file) => raw.read(dir, file),
    write: async (dir, file, data) => { live(); await raw.write(dir, file, data); },
    retire: async (dir, file) => { live(); await raw.retire(dir, file); },
    renameDir: async (from, to) => { live(); await raw.renameDir(from, to); },
    removeEmptyDir: async (dir) => { live(); await raw.removeEmptyDir(dir); },
  };
  const record = (id: string, rec: SyncRecord | null): void => {
    live();
    setRecord(id, rec);
  };
  const doSave = createSaver(raw, photos, record, live);

  let chain: Promise<unknown> = Promise.resolve();
  /** Runs folder operations one at a time; a failure doesn't stop the ones queued after it. */
  function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = chain.then(() => {
      live();
      return fn();
    });
    chain = run.catch(() => undefined);
    return run;
  }

  /**
   * Puts the scan's photos into the photo store, then saves the project to the browser copy and records it.
   * Just before that save (no await in between), the browser copy is checked: if this is a conflict, or the
   * copy changed since the scan saw it (`seen`), the current app version is first kept as a conflict copy,
   * which is returned.
   */
  async function importScan(scan: Scan, sources: Source[], rec: SyncRecord | undefined, conflict: boolean, seen: string | null): Promise<Project | null> {
    if (scan.newText !== undefined) await folder.write(scan.dir, JSON_FILE, scan.newText);
    live();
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
    live();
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
    record(p.id, out);
    return copy;
  }

  /** The action for one scanned project, or null (with a reason) when it must be skipped. Throws on a read error. */
  async function planOne(id: string, s: Scan, isFresh: boolean, records: Record<string, SyncRecord>, stored: Set<string>): Promise<Action | null> {
    const rec = isFresh ? undefined : records[id];
    const browser = isFresh ? null : store.load(id);
    const hashes = new Map<string, { hash: string; blob?: Blob }>();
    for (const name of referencedFiles(s.files)) {
      const info = s.infos.find((i) => i.name === name);
      if (info) hashes.set(name, await hashFile(folder, s.dir, info, rec?.files[name]));
    }
    let kind: 'none' | 'write' | 'import' | 'update' | 'conflict';
    if (!browser) kind = 'import';
    else if (!rec) kind = s.project.updatedAt === browser.updatedAt ? 'update' : 'conflict';
    else {
      const diskChanged = s.jsonHash !== rec.jsonHash || [...hashes].some(([n, h]) => h.hash !== rec.files[n]?.hash);
      const appChanged = browser.updatedAt !== rec.updatedAt;
      kind = diskChanged ? (appChanged ? 'conflict' : 'update') : appChanged ? 'write' : 'none';
    }
    if (kind === 'conflict' && browser) {
      // Already the same project (e.g. the record was lost after a write): adopt it, no conflict copy.
      const adopted = await adoption(photos, s, hashes, browser, rec);
      if (adopted) return { kind: 'adopt', id, rec: adopted, changed: true };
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
      return { kind, id, rec: { ...relinked!, files }, changed };
    }
    if (kind === 'write') return { kind, id, rec: relinked };
    // Imports: reuse a stored key for an unchanged (or vanished) recorded file, else read the file.
    if (s.project.room && !s.files.room) return null;
    const sources: Source[] = [];
    for (const name of referencedFiles(s.files)) {
      const h = hashes.get(name);
      const e = rec?.files[name];
      const info = s.infos.find((i) => i.name === name);
      if (e && stored.has(e.key) && (!h || h.hash === e.hash)) { sources.push({ name, key: e.key, hash: e.hash, info }); continue; }
      const blob = h ? (h.blob ?? (await folder.read(s.dir, name))) : null;
      if (!h || !blob) return null; // a photo it names is missing or unreadable, and not stored
      sources.push({ name, blob, hash: h.hash, info });
    }
    return { kind, id, scan: s, sources, rec, seen: browser?.updatedAt ?? null };
  }

  /**
   * Reads the whole folder and decides what to do, changing nothing. Throws only when the folder
   * itself can't be listed; a project whose files can't be read is skipped.
   */
  async function readPlan(): Promise<{ actions: Action[]; skipped: SkippedProject[] }> {
    const records = readSync();
    const dirs = (await folder.listDirs()).sort();
    const stored = new Set(await photos.keys());
    const scans: Scan[] = [];
    const skipped: SkippedProject[] = [];
    /** Folders left alone: never marked missing, never given a record's id. */
    const broken = new Set<string>();
    /** Ids named by unreadable project.json files: those projects are already in the folder, so never written anew. */
    const brokenIds = new Set<string>();
    for (const dir of dirs) {
      let text: string | null = null;
      try {
        const infos = await folder.listFiles(dir);
        if (!infos.some((i) => i.name === JSON_FILE)) continue;
        const blob = await folder.read(dir, JSON_FILE);
        if (!blob) throw new Error(`Could not read ${dir}/${JSON_FILE}`);
        text = await readText(blob);
        const { project, files } = fromFolderJson(text); // a broken project.json is left alone
        scans.push({ dir, infos, text, project, files, jsonHash: await sha256(blob), hasId: jsonId(text) !== null });
      } catch {
        broken.add(dir);
        const id = text === null ? null : jsonId(text);
        if (id) brokenIds.add(id);
        skipped.push(skipEntry(dir, id, text === null ? null : jsonName(text)));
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
      const recDir = records[id]?.dir;
      // The recorded folder couldn't be read this time: it keeps the id, so the readable copies don't take it.
      const keeper = recDir !== undefined && broken.has(recDir) ? undefined : (group.find((s) => s.dir === recDir) ?? group[0]);
      if (keeper) byId.set(id, keeper);
      for (const s of group) if (s !== keeper) giveNewId(s);
    }
    for (const s of scans) if (!s.hasId) giveNewId(s);

    const actions: Action[] = [];
    for (const [id, s] of byId) {
      try {
        const a = await planOne(id, s, fresh.has(s), records, stored);
        if (a) actions.push(a);
        else skipped.push(skipEntry(s.dir, id, s.project.name));
      } catch {
        skipped.push(skipEntry(s.dir, id, s.project.name));
      }
    }

    for (const [id, rec] of Object.entries(records)) {
      if (byId.has(id) || broken.has(rec.dir)) continue;
      actions.push(store.load(id) ? { kind: 'missing', id, rec } : { kind: 'drop', id });
    }
    for (const s of store.list()) {
      if (!records[s.id] && !byId.has(s.id) && !brokenIds.has(s.id) && !deps.skip?.(s.id)) actions.push({ kind: 'write', id: s.id });
    }
    return { actions, skipped };
  }

  /** Carries out one planned action, adding to the report. Throws on any failure. */
  async function apply(a: Action, report: SyncReport): Promise<void> {
    switch (a.kind) {
      case 'none':
      case 'adopt':
        if (a.changed) record(a.id, a.rec);
        return;
      case 'write': {
        if (a.rec) record(a.id, a.rec);
        const p = store.load(a.id);
        if (p && (await doSave(p))) report.written.push(a.id);
        return;
      }
      case 'import':
      case 'update':
      case 'conflict': {
        const copy = await importScan(a.scan, a.sources, a.rec, a.kind === 'conflict', a.seen);
        if (!copy) {
          (a.kind === 'import' ? report.imported : report.updated).push(a.id);
          return;
        }
        report.conflicts.push(a.id);
        report.conflictCopies.push({ of: a.id, copy: copy.id });
        try {
          if (await doSave(copy)) report.written.push(copy.id);
        } catch (e) {
          if (e instanceof SyncStopped) throw e;
          report.skipped.push(skipEntry(undefined, copy.id, copy.name, 'write')); // kept in the browser; written next time
        }
        return;
      }
      case 'missing':
        if (!a.rec.missing) record(a.id, { ...a.rec, missing: true });
        return;
      case 'drop':
        record(a.id, null);
        return;
    }
  }

  /** What to name in the report when an action fails. */
  function skipOf(a: Action): SkippedProject {
    if ('scan' in a) return skipEntry(a.scan.dir, a.id, a.scan.project.name);
    const dir = 'rec' in a ? a.rec?.dir : undefined;
    const name = store.list().find((s) => s.id === a.id)?.name;
    return skipEntry(dir ?? readSync()[a.id]?.dir, a.id, name, a.kind === 'write' ? 'write' : 'read');
  }

  async function syncAll(): Promise<SyncReport> {
    const report: SyncReport = { ok: true, imported: [], updated: [], written: [], conflicts: [], conflictCopies: [], skipped: [], missing: [] };
    let plan: Awaited<ReturnType<typeof readPlan>>;
    try {
      plan = await readPlan();
    } catch {
      return { ...report, ok: false };
    }
    report.skipped.push(...plan.skipped);
    for (const a of plan.actions) {
      live();
      try {
        await apply(a, report);
      } catch (e) {
        if (e instanceof SyncStopped) throw e;
        report.skipped.push(skipOf(a)); // that project is left as it was; the rest still sync
      }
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
        record(id, null);
      });
    },
    putBack(id: string): Promise<void> {
      return enqueue(async () => {
        const p = store.load(id);
        if (!p) throw new Error('Project not found');
        await doSave(p, true);
      });
    },
    /** Drops a project's record; does nothing once the engine is stale. */
    forget(id: string): void {
      if (deps.alive && !deps.alive()) return;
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
