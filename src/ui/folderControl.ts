import type { Project } from '../model/types';
import type { PhotoStore } from '../model/photoStore';
import type { SaveResult, createStore } from '../model/store';
import * as handleModule from '../folder/handle';
import { directoryFolder, type ProjectFolder } from '../folder/projectFolder';
import { createFolderSync, type SyncReport } from '../folder/sync';
import { clearSync, readSync, setRecord } from '../folder/syncState';
import { conflictName } from '../folder/syncPlan';
import { button, el } from './fields';
import { q, readIds, writeIds } from './folderNotices';
import { createAnnouncer } from './folderAnnounce';

type Store = ReturnType<typeof createStore>;
type Sync = ReturnType<typeof createFolderSync>;

export type FolderState = 'unsupported' | 'none' | 'disconnected' | 'lost' | 'saving' | 'saved' | 'error';
export type FolderControl = ReturnType<typeof createFolderControl>;

export interface FolderControlDeps {
  store: Store;
  photos: PhotoStore;
  current: () => Project;
  /** Open this project through the app's normal path (the folder had a newer version of the open one). */
  reopen: (p: Project) => void;
  notify: (text: string) => void;
  handles?: typeof handleModule;
  /** Wraps a picked handle; tests pass a memory folder. */
  folderFor?: (h: FileSystemDirectoryHandle) => ProjectFolder;
  /**
   * Writes the open project's pending edits (or edits whose last save failed) to the browser copy before
   * a scan reads it. False when that browser save failed: the edits are only in memory.
   */
  flush?: () => boolean | void;
}

/** The project's content apart from its save stamp. */
const contentKey = (p: Project): string => JSON.stringify({ ...p, updatedAt: '' });
/** The content that counts as an edit: also leaves out the selected frame. */
const editKey = (p: Project): string => JSON.stringify({ ...p, updatedAt: '', selectedFrameId: null });

/** Browser projects the owner chose not to copy into the folder (left out of syncAll until they are saved). */
const SKIP_KEY = 'fd:folder-skip';
/** Projects deleted in the app while the folder wasn't connected: retired on the next connection. */
const REMOVE_KEY = 'fd:folder-remove';

/**
 * The project folder from the app's side: connecting, the header status, and when to sync and write.
 * Folder failures only change the status; nothing here throws into the app's save path.
 */
export function createFolderControl(deps: FolderControlDeps) {
  const { store, photos } = deps;
  const h = deps.handles ?? handleModule;
  const folderFor = deps.folderFor ?? directoryFolder;
  const supported = h.folderSupported();

  let handle: FileSystemDirectoryHandle | null = null;
  let sync: Sync | null = null;
  /** Permission granted and the engine made. */
  let connected = false;
  /** The saved folder isn't where its handle points (moved or renamed): only picking it again helps. */
  let lost = false;
  /** The first syncAll after connecting finished; until then saves are only remembered. */
  let ready = false;
  /** A folder scan or write failed since the last good sync. */
  let broken = false;
  /** choose() made a new connection: ask about copying browser projects after its first sync. */
  let offer = false;
  let busy = 0;
  /** Bumped on every connect and disconnect, so results of an older connection are dropped. */
  let gen = 0;
  const pending = new Set<string>();
  /** Per project, the edit key last saved, adopted, or seen at the start of a scan. */
  const known = new Map<string, string>();
  /** The app's flush; false when the browser save failed (a throw counts as failed). */
  const flush = (): boolean => {
    try { return deps.flush?.() !== false; } catch { return false; }
  };
  const news = createAnnouncer({ store, current: deps.current, reopen: deps.reopen, notify: deps.notify, flush });

  const status = el('span', 'folder-status');
  const label = el('span', 'folder-status-text');
  const again = button('Reconnect', () => { void reconnect(); }, 'btn btn-small');
  const find = button('Find folder…', () => { void choose(); }, 'btn btn-small');

  function state(): FolderState {
    if (!supported) return 'unsupported';
    if (!handle) return 'none';
    if (lost) return 'lost';
    if (!connected) return 'disconnected';
    if (broken) return 'error';
    return busy > 0 || !ready ? 'saving' : 'saved';
  }

  function render(): void {
    const s = state();
    status.className = `folder-status folder-${s}`;
    status.hidden = s === 'unsupported' || s === 'none';
    status.title = status.hidden ? '' : handle?.name ?? '';
    if (status.hidden) { status.replaceChildren(); return; }
    if (s === 'lost') { label.textContent = 'Folder not found'; status.replaceChildren(label, find); return; }
    const off = s === 'disconnected' || s === 'error';
    label.textContent = off ? 'Folder not connected' : s === 'saving' ? 'Saving…' : 'Saved to folder';
    status.replaceChildren(label, ...(off ? [again] : []));
  }

  async function track<T>(fn: () => Promise<T>): Promise<T> {
    busy++;
    render();
    try {
      return await fn();
    } finally {
      busy--;
      render();
    }
  }

  /** Marks the connection broken when a folder operation of the current connection fails. */
  function failed(g: number): void {
    if (g !== gen) return;
    broken = true;
    render();
  }

  /** A new engine for connection `g`: once gen moves on, its queued jobs stop without touching anything. */
  function connectTo(hd: FileSystemDirectoryHandle, g: number): void {
    sync = createFolderSync({
      folder: folderFor(hd), store, photos, skip: (id) => readIds(SKIP_KEY).has(id), alive: () => g === gen,
    });
    handle = hd;
    connected = true;
    lost = false;
    broken = false;
    ready = false;
  }

  const isNotFound = (e: unknown): boolean => (e as { name?: string } | null)?.name === 'NotFoundError';

  /** The folder can't be found where it was: say so and wait for Find folder…. */
  function markLost(hd: FileSystemDirectoryHandle): void {
    lost = true;
    connected = false;
    sync = null;
    render();
    deps.notify(`Couldn't find the folder ${q(hd.name)}. If you moved or renamed it, use Find folder… to choose it in its new place.`);
  }

  /** Whether the folder is still where the handle points; a failed check counts as there. */
  async function there(hd: FileSystemDirectoryHandle): Promise<boolean> {
    try { return await h.reachable(hd); } catch { return true; }
  }

  async function runSync(): Promise<SyncReport | null> {
    const s = sync;
    const g = gen;
    if (!s || !connected) return null;
    // Edits whose browser save failed are not "known": a later stamp check keeps them as a copy or holds them.
    const cur = deps.current();
    if (flush()) known.set(cur.id, editKey(cur));
    const before = new Map(store.list().map((x) => [x.id, x.name]));
    const mine = news.begin(g);
    let report: SyncReport | null = null;
    try {
      report = await track(() => s.syncAll()).catch(() => null);
      if (g !== gen || !report) { news.openStaleCopy(mine); }
      if (g !== gen) return report;
      broken = !report?.ok;
      if (report) news.announce(report, before, mine);
    } finally {
      news.end(mine);
    }
    render();
    return report;
  }

  async function offerCopy(g: number): Promise<void> {
    const records = readSync();
    const waiting = store.list().filter((s) => !records[s.id]);
    if (waiting.length === 0) { writeIds(SKIP_KEY, new Set()); return; }
    const n = waiting.length;
    if (!confirm(`Copy ${n} ${n === 1 ? 'project' : 'projects'} into this folder?`)) {
      writeIds(SKIP_KEY, new Set(waiting.map((s) => s.id)));
      return;
    }
    writeIds(SKIP_KEY, new Set());
    const s = sync!;
    await track(() => s.copyAll()).catch(() => failed(g));
  }

  function write(id: string): void {
    const s = sync;
    const g = gen;
    const p = store.load(id);
    if (!s || !p) return;
    const skip = readIds(SKIP_KEY);
    if (skip.delete(id)) writeIds(SKIP_KEY, skip);
    track(() => s.save(p)).catch(() => failed(g));
  }

  /** The first sync of a connection, then the copy offer and the saves that waited for it. */
  async function firstSync(g: number): Promise<SyncReport | null> {
    const s = sync!;
    const removals = readIds(REMOVE_KEY);
    for (const id of removals) {
      try {
        await track(() => s.remove(id));
        removals.delete(id);
      } catch { /* tried again next connection */ }
    }
    if (g !== gen) return null; // Change…/Disconnect cleared the list meanwhile: don't write it back
    writeIds(REMOVE_KEY, removals);
    const r = await runSync();
    if (g !== gen || !r?.ok) return r;
    if (offer) {
      offer = false;
      await offerCopy(g);
      if (g !== gen) return r;
    }
    ready = true;
    render();
    const ids = [...pending];
    pending.clear();
    ids.forEach(write);
    return r;
  }

  async function start(): Promise<void> {
    if (!supported) return;
    let hd: FileSystemDirectoryHandle | null = null;
    try { hd = await h.savedHandle(); } catch { /* no saved folder */ }
    if (!hd || handle) return;
    const g = ++gen;
    handle = hd;
    render();
    let perm: 'granted' | 'denied' | 'prompt' = 'prompt';
    try { perm = await h.permission(hd, false); } catch { /* treated as needing a click */ }
    if (g !== gen) return;
    if (perm !== 'granted') { render(); return; }
    const ok = await there(hd);
    if (g !== gen) return;
    if (!ok) { markLost(hd); return; }
    connectTo(hd, g);
    await firstSync(g);
  }

  async function choose(): Promise<void> {
    if (!supported) return;
    let hd: FileSystemDirectoryHandle | null;
    try {
      hd = await h.pickFolder();
    } catch {
      deps.notify("Couldn't open that folder.");
      return;
    }
    if (!hd) return;
    const g = ++gen;
    // A new folder starts fresh: no sync state, no saves meant for the old folder, and every browser
    // project waits for the copy offer.
    pending.clear();
    clearSync();
    writeIds(REMOVE_KEY, new Set());
    writeIds(SKIP_KEY, new Set(store.list().map((s) => s.id)));
    sync = null;
    connectTo(hd, g);
    offer = true;
    render();
    try { await h.saveHandle(hd); } catch { /* remembered for this session only */ }
    await firstSync(g);
  }

  async function reconnect(): Promise<void> {
    const hd = handle;
    if (!hd) return;
    const g = ++gen;
    let perm: 'granted' | 'denied' | 'prompt' = 'denied';
    let missing = false;
    try { perm = await h.permission(hd, true); } catch (e) { missing = isNotFound(e); }
    if (g !== gen) return;
    if (!missing && perm === 'granted') missing = !(await there(hd));
    if (g !== gen) return;
    if (missing) { markLost(hd); return; }
    if (perm !== 'granted') { connected = false; render(); return; }
    connectTo(hd, g);
    await firstSync(g);
  }

  async function disconnect(): Promise<void> {
    gen++;
    handle = null;
    lost = false;
    sync = null;
    connected = false;
    ready = false;
    broken = false;
    offer = false;
    news.clear();
    pending.clear();
    clearSync();
    writeIds(SKIP_KEY, new Set());
    writeIds(REMOVE_KEY, new Set());
    render();
    try { await h.saveHandle(null); } catch { /* best-effort */ }
  }

  /** Call after the browser copy saved `p`. Writes it when connected and caught up; otherwise remembers it. */
  function saved(p: Project): void {
    if (!supported) return;
    try {
      if (connected && ready && !broken) write(p.id);
      else pending.add(p.id);
    } catch { /* never into the save path */ }
  }

  /** `p` has edits but its browser copy was replaced: keep them as a conflict copy, or hold them if that fails. */
  function keepAsCopy(p: Project): SaveResult | null {
    // No edits since the last save or the start of the scan: the reopen brings the new version.
    if (known.get(p.id) === editKey(p)) return null;
    const copy: Project = { ...structuredClone(p), id: crypto.randomUUID(), name: conflictName(p.name, new Date()) };
    const r = store.save(copy);
    if (!r.ok) { news.hold(p.id); return r; }
    news.release(p.id);
    known.set(p.id, editKey(p));
    saved(copy);
    news.note(`Kept both versions of ${q(p.name)}: your changes are in ${q(copy.name)}.`);
    // The running scan's announce reopens the project; otherwise nothing will, so open the copy now or
    // every later edit to `p` (still on the old stamp) would make another copy.
    news.copied(p, copy, gen);
    return r;
  }

  render();
  return {
    status,
    start,
    choose,
    reconnect,
    disconnect,
    saved,
    /**
     * The app's save: the browser copy, then the folder. null, saving nothing, when `p` matches the browser
     * copy apart from updatedAt, so opening a project doesn't count as a change to it.
     */
    persist(p: Project): SaveResult | null {
      const stored = store.load(p.id);
      if (stored && stored.updatedAt !== p.updatedAt) {
        // Something else (a folder sync) replaced the browser copy since `p` was loaded or saved: never overwrite it.
        if (editKey(stored) !== editKey(p)) return keepAsCopy(p);
        p.updatedAt = stored.updatedAt; // same content: adopt the new stamp
      }
      if (stored && contentKey(stored) === contentKey(p)) return null;
      // Only the selected frame changed: keep it in the browser, but it isn't an edit (no new stamp, no folder write).
      if (stored && editKey(stored) === editKey(p)) return store.save(p, { keepStamp: true });
      const r = store.save(p);
      if (r.ok) { known.set(p.id, editKey(p)); saved(p); } // after store.save stamped updatedAt
      return r;
    },
    /** A sync for the Projects dialog; null when not connected. */
    async refresh(): Promise<SyncReport | null> {
      if (!connected || !sync) return null;
      return ready ? runSync() : firstSync(gen);
    },
    /** The project was deleted in the app: its folder moves to Deleted projects (now, or on the next connection). */
    removed(id: string): void {
      pending.delete(id);
      const skip = readIds(SKIP_KEY);
      if (skip.delete(id)) writeIds(SKIP_KEY, skip);
      if (!readSync()[id]) return;
      const s = sync;
      const g = gen;
      if (s && connected) {
        track(() => s.remove(id)).catch(() => failed(g));
        return;
      }
      const later = readIds(REMOVE_KEY);
      writeIds(REMOVE_KEY, later.add(id));
    },
    missing(id: string): boolean {
      return connected && !!readSync()[id]?.missing;
    },
    /** The project has a copy in the folder: a folder is set, it has a sync record, and it isn't missing. */
    inFolder(id: string): boolean {
      const rec = readSync()[id];
      return !!handle && !!rec && !rec.missing;
    },
    async putBack(id: string): Promise<void> {
      const s = sync;
      const g = gen;
      if (!s || !connected) throw new Error('The folder is not connected.');
      await track(() => s.putBack(id)).catch((e: unknown) => { failed(g); throw e; });
    },
    /** The project was removed from the browser after going missing from the folder. */
    forget(id: string): void {
      pending.delete(id);
      setRecord(id, null);
    },
    state,
    folderName: (): string | null => handle?.name ?? null,
  };
}
