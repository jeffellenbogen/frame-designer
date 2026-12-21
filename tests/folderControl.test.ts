import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createFolderControl, type FolderControlDeps } from '../src/ui/folderControl';
import { memoryFolder } from '../src/folder/projectFolder';
import { planFiles, toFolderJson } from '../src/folder/format';
import { readSync } from '../src/folder/syncState';
import { readText, SyncStopped } from '../src/folder/syncPlan';
import { createStore } from '../src/model/store';
import { createPhotoStore } from '../src/model/photoStore';
import { defaultProject } from '../src/model/defaults';
import type { Project } from '../src/model/types';
import type * as Handles from '../src/folder/handle';

type Perm = 'granted' | 'denied' | 'prompt';

/** A stand-in for the handle module: a saved handle, a picker and permission answers set by the test. */
function fakeHandles(opts: { supported?: boolean; saved?: string | null; perm?: Perm; ask?: Perm; pick?: string | null; gone?: boolean } = {}) {
  const handle = (name: string) => ({ name, kind: 'directory' }) as unknown as FileSystemDirectoryHandle;
  let saved: FileSystemDirectoryHandle | null = opts.saved ? handle(opts.saved) : null;
  const h = {
    folderSupported: vi.fn(() => opts.supported ?? true),
    pickFolder: vi.fn(async () => (opts.pick === null ? null : handle(opts.pick ?? 'Frame Designer'))),
    savedHandle: vi.fn(async () => saved),
    saveHandle: vi.fn(async (x: FileSystemDirectoryHandle | null) => { saved = x; }),
    permission: vi.fn(async (_h: FileSystemDirectoryHandle, ask: boolean): Promise<Perm> => (ask ? opts.ask ?? 'granted' : opts.perm ?? 'granted')),
    reachable: vi.fn(async (_h: FileSystemDirectoryHandle) => !opts.gone),
  };
  return h as typeof h & typeof Handles;
}

function setup(handles: ReturnType<typeof fakeHandles>, current?: Project, extra: Partial<FolderControlDeps> = {}) {
  const store = createStore(localStorage);
  const photos = createPhotoStore(new IDBFactory());
  const folder = memoryFolder();
  const open = current ?? defaultProject('wall');
  if (!current) { open.name = 'Open one'; store.save(open); }
  const reopen = vi.fn();
  const notify = vi.fn();
  let shown = open;
  const control = createFolderControl({
    store, photos, current: () => shown, reopen, notify, handles, folderFor: () => folder, ...extra,
  });
  /** The app switches to `p` (what current() returns from now on). */
  const show = (p: Project) => { shown = p; };
  return { store, photos, folder, open, reopen, notify, control, show };
}

function saveProject(store: ReturnType<typeof createStore>, name: string): Project {
  const p = defaultProject('wall');
  p.name = name;
  store.save(p);
  return p;
}

/** A project that exists only on disk. */
async function diskProject(folder: ReturnType<typeof memoryFolder>, name: string): Promise<Project> {
  const p = defaultProject('wall');
  p.name = name;
  await folder.write(name, 'project.json', toFolderJson(p, planFiles(p, {})));
  return p;
}

const settle = () => new Promise((r) => setTimeout(r, 20));
/** Waits until `ok()` holds (up to 2 s): for work whose time depends on how busy the test run is. */
async function until(ok: () => boolean): Promise<void> {
  for (let t = 0; t < 100 && !ok(); t++) await settle();
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('createFolderControl', () => {
  it('unsupported browser shows no folder UI and no status', async () => {
    const handles = fakeHandles({ supported: false, saved: 'Frame Designer' });
    const env = setup(handles);
    await env.control.start();
    expect(env.control.state()).toBe('unsupported');
    expect(env.control.status.hidden).toBe(true);
    expect(env.control.status.textContent).toBe('');
    expect(handles.savedHandle).not.toHaveBeenCalled();
    env.control.saved(env.open);
    await settle();
    expect(await env.folder.listDirs()).toEqual([]);
  });

  it('start with a granted handle syncs and reports saved', async () => {
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'granted' }));
    await diskProject(env.folder, 'Jones hall');
    await env.control.start();
    expect(env.control.state()).toBe('saved');
    expect(env.control.status.hidden).toBe(false);
    expect(env.control.status.textContent).toContain('Saved to folder');
    expect(env.control.status.title).toBe('Frame Designer');
    expect(env.control.folderName()).toBe('Frame Designer');
    // The browser project went to the folder; the disk one came into the browser and was announced by name.
    expect((await env.folder.listDirs()).sort()).toEqual(['Jones hall', 'Open one']);
    expect(env.store.list().map((s) => s.name)).toContain('Jones hall');
    expect(env.notify).toHaveBeenCalledTimes(1);
    expect(env.notify.mock.calls[0][0]).toContain('“Jones hall”');
    expect(env.notify.mock.calls[0][0]).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
  });

  it('start with a prompt handle reports disconnected and Reconnect syncs after permission', async () => {
    const handles = fakeHandles({ saved: 'Frame Designer', perm: 'prompt', ask: 'granted' });
    const env = setup(handles);
    await env.control.start();
    expect(env.control.state()).toBe('disconnected');
    expect(env.control.status.textContent).toContain('Folder not connected');
    expect(await env.folder.listDirs()).toEqual([]);
    const reconnect = [...env.control.status.querySelectorAll('button')].find((b) => b.textContent === 'Reconnect');
    expect(reconnect).toBeTruthy();
    reconnect!.click();
    await until(() => env.control.state() === 'saved');
    expect(handles.permission).toHaveBeenLastCalledWith(expect.anything(), true);
    expect(env.control.state()).toBe('saved');
    expect(env.control.status.textContent).toContain('Saved to folder');
    expect(await env.folder.listDirs()).toEqual(['Open one']);
  });

  it('choose offers to copy browser projects once', async () => {
    const handles = fakeHandles({ pick: 'Frame Designer' });
    const env = setup(handles);
    saveProject(env.store, 'Smith dining room');
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await env.control.choose();
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith('Copy 2 projects into this folder?');
    expect(handles.saveHandle).toHaveBeenCalled();
    expect((await env.folder.listDirs()).sort()).toEqual(['Open one', 'Smith dining room']);
    expect(env.control.state()).toBe('saved');
    // Later syncs and saves don't ask again.
    await env.control.refresh();
    env.control.saved(env.open);
    await settle();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('choose keeps browser projects out of the folder when the copy is declined', async () => {
    const env = setup(fakeHandles({ pick: 'Frame Designer' }));
    const other = saveProject(env.store, 'Smith dining room');
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await env.control.choose();
    await env.control.refresh();
    expect(await env.folder.listDirs()).toEqual([]);
    expect(env.control.state()).toBe('saved');
    // Working on a project puts it in the folder; the others stay in the browser only.
    env.control.saved(env.open);
    await settle();
    expect(await env.folder.listDirs()).toEqual(['Open one']);
    expect(readSync()[other.id]).toBeUndefined();
  });

  it('saves waiting for the old folder are not written into a newly chosen one after the copy is declined', async () => {
    const env = setup(fakeHandles({ saved: 'Old folder', perm: 'prompt', pick: 'New folder' }));
    const other = saveProject(env.store, 'Smith dining room');
    await env.control.start();
    expect(env.control.state()).toBe('disconnected');
    env.control.saved(other); // waits for the old folder to reconnect
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await env.control.choose();
    await settle();
    expect(await env.folder.listDirs()).toEqual([]);
    expect(readSync()[other.id]).toBeUndefined();
  });

  it('inFolder is true only for a project with a folder copy that is not missing', async () => {
    const env = setup(fakeHandles({ pick: 'Frame Designer' }));
    const declined = saveProject(env.store, 'Smith dining room');
    expect(env.control.inFolder(env.open.id)).toBe(false); // no folder yet
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await env.control.choose();
    expect(env.control.inFolder(declined.id)).toBe(false); // the copy was declined
    env.control.saved(env.open);
    await settle();
    expect(env.control.inFolder(env.open.id)).toBe(true);
    await env.folder.retire('Open one');
    await env.control.refresh();
    expect(env.control.missing(env.open.id)).toBe(true);
    expect(env.control.inFolder(env.open.id)).toBe(false); // missing from the folder
    await env.control.disconnect();
    expect(env.control.inFolder(env.open.id)).toBe(false);
  });

  it('disconnect keeps browser projects', async () => {
    const handles = fakeHandles({ saved: 'Frame Designer', perm: 'granted' });
    const env = setup(handles);
    saveProject(env.store, 'Smith dining room');
    await env.control.start();
    expect(Object.keys(readSync())).toHaveLength(2);
    await env.control.disconnect();
    expect(env.control.state()).toBe('none');
    expect(env.control.status.hidden).toBe(true);
    expect(env.control.folderName()).toBeNull();
    expect(handles.saveHandle).toHaveBeenLastCalledWith(null);
    expect(readSync()).toEqual({});
    expect(env.store.list().map((s) => s.name).sort()).toEqual(['Open one', 'Smith dining room']);
    // The folder's files are left alone.
    expect((await env.folder.listDirs()).sort()).toEqual(['Open one', 'Smith dining room']);
  });

  it('saved() while disconnected does nothing and does not throw', async () => {
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'prompt' }));
    await env.control.start();
    expect(() => env.control.saved(env.open)).not.toThrow();
    await settle();
    expect(await env.folder.listDirs()).toEqual([]);
    expect(env.control.state()).toBe('disconnected');

    const none = setup(fakeHandles({ saved: null }));
    await none.control.start();
    expect(() => none.control.saved(none.open)).not.toThrow();
    expect(none.control.state()).toBe('none');
  });

  it('a failed folder write shows not connected and never throws', async () => {
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'granted' }));
    await env.control.start();
    env.folder.failing = true;
    env.open.name = 'Renamed';
    env.store.save(env.open);
    expect(() => env.control.saved(env.open)).not.toThrow();
    await settle();
    expect(env.control.state()).toBe('error');
    expect(env.control.status.textContent).toContain('Folder not connected');
  });

  it('saves made before the first sync finishes wait for it and make no duplicate folder', async () => {
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'granted' }));
    const started = env.control.start();
    env.control.saved(env.open);
    env.control.saved(env.open);
    await started;
    await settle();
    expect(await env.folder.listDirs()).toEqual(['Open one']);
  });

  it('reopens the open project when the folder has a newer version, and names conflict copies', async () => {
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'granted' }));
    await env.control.start();
    // Edited on disk only: the open project is reopened from the browser copy.
    const json = JSON.parse(await readText((await env.folder.read('Open one', 'project.json'))!));
    json.project.wall.width = 200;
    await env.folder.write('Open one', 'project.json', JSON.stringify(json));
    await env.control.refresh();
    expect(env.reopen).toHaveBeenCalledTimes(1);
    expect(env.reopen.mock.calls[0][0].wall.width).toBe(200);
    // Edited in both places: the notice names both projects.
    json.project.wall.width = 210;
    await env.folder.write('Open one', 'project.json', JSON.stringify(json));
    await settle(); // a later updatedAt than the import's
    env.store.save(env.store.load(env.open.id)!);
    await env.control.refresh();
    const text = env.notify.mock.calls.at(-1)![0] as string;
    expect(text).toMatch(/^Kept both versions of “Open one”: your changes are in “Open one \(conflict copy \d{4}-\d\d-\d\d\)”\.$/);
  });

  it('missing projects can be put back or forgotten', async () => {
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'granted' }));
    await env.control.start();
    await env.folder.retire('Open one');
    await env.control.refresh();
    expect(env.control.missing(env.open.id)).toBe(true);
    await env.control.putBack(env.open.id);
    expect(env.control.missing(env.open.id)).toBe(false);
    expect(await env.folder.listDirs()).toEqual(['Open one']);
    env.control.removed(env.open.id);
    await settle();
    expect(await env.folder.listDirs()).toEqual([]);
    expect(env.folder.deletedNames().length).toBeGreaterThan(0);
  });

  it('edits made during a scan that reopens the open project are kept as a conflict copy', async () => {
    let unsaved = false;
    // The app's flush: runs the pending save, if any.
    const flush = vi.fn(() => { if (unsaved) { unsaved = false; env.control.persist(env.open); } });
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'granted' }), undefined, { flush });
    await env.control.start();
    const json = JSON.parse(await readText((await env.folder.read('Open one', 'project.json'))!));
    json.project.wall.width = 200;
    await env.folder.write('Open one', 'project.json', JSON.stringify(json));
    // The owner keeps typing while the scan runs: the edit sits in the app's save timer.
    const listDirs = env.folder.listDirs.bind(env.folder);
    env.folder.listDirs = async () => {
      if (!unsaved) { unsaved = true; env.open.wall.width = 150; }
      return listDirs();
    };
    await env.control.refresh();
    expect(flush).toHaveBeenCalled();
    expect(env.reopen).toHaveBeenCalledTimes(1);
    expect(env.reopen.mock.calls[0][0].wall.width).toBe(200);
    const copy = env.store.list().find((s) => s.name.startsWith('Open one (conflict copy '));
    expect(copy).toBeTruthy();
    expect(env.store.load(copy!.id)!.wall.width).toBe(150);
    expect(env.notify.mock.calls.at(-1)![0]).toBe(`Kept both versions of “Open one”: your changes are in “${copy!.name}”.`);
    await settle();
    expect(await env.folder.listDirs()).toContain(copy!.name);
  });

  it('persist leaves an unchanged project alone and saves and writes a changed one', async () => {
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'granted' }));
    await env.control.start();
    const disk = async () => readText((await env.folder.read('Open one', 'project.json'))!);
    const before = await disk();
    const loaded = env.store.load(env.open.id)!;
    const stamp = loaded.updatedAt;
    await settle();
    expect(env.control.persist(loaded)).toBeNull();
    expect(env.store.load(env.open.id)!.updatedAt).toBe(stamp);
    await settle();
    expect(await disk()).toBe(before);
    loaded.wall.width = 222;
    expect(env.control.persist(loaded)).toEqual({ ok: true });
    expect(env.store.load(env.open.id)!.wall.width).toBe(222);
    await settle();
    expect(JSON.parse(await disk()).project.wall.width).toBe(222);
  });

  it('a relaunch that only opens the project takes a newer disk version without a conflict copy', async () => {
    const handles = fakeHandles({ saved: 'Frame Designer', perm: 'granted' });
    const env = setup(handles);
    await env.control.start();
    const json = JSON.parse(await readText((await env.folder.read('Open one', 'project.json'))!));
    json.project.wall.width = 200;
    await env.folder.write('Open one', 'project.json', JSON.stringify(json));
    await settle();
    // Next launch: the app opens the last project and its first save runs before the folder connects.
    const open = env.store.load(env.open.id)!;
    const notify = vi.fn();
    const reopen = vi.fn();
    const again = createFolderControl({
      store: env.store, photos: env.photos, current: () => open, reopen, notify, handles, folderFor: () => env.folder,
    });
    again.persist(open);
    await again.start();
    expect(notify).not.toHaveBeenCalled();
    expect(env.store.list()).toHaveLength(1);
    expect(reopen).toHaveBeenCalledTimes(1);
    expect(env.store.load(env.open.id)!.wall.width).toBe(200);
  });

  /** Starts connected, edits Open one on disk, and adds a second project so syncAll has a write after the import. */
  async function afterImportSetup() {
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'granted' }));
    await env.control.start();
    const json = JSON.parse(await readText((await env.folder.read('Open one', 'project.json'))!));
    json.project.wall.width = 200;
    await env.folder.write('Open one', 'project.json', JSON.stringify(json));
    saveProject(env.store, 'Later one');
    /** Runs `fn` once, at the first folder write after the import replaced the browser copy. */
    const atWrite = (fn: () => void) => {
      const write = env.folder.write.bind(env.folder);
      let fired = false;
      env.folder.write = async (dir, file, data) => {
        if (!fired && env.store.load(env.open.id)!.wall.width === 200) { fired = true; fn(); }
        return write(dir, file, data);
      };
    };
    return { env, atWrite };
  }

  it('a save timer firing after the import but before announce keeps the disk version and copies the edits', async () => {
    const { env, atWrite } = await afterImportSetup();
    atWrite(() => {
      env.open.wall.width = 150;
      env.control.persist(env.open); // the app's 500 ms timer
    });
    await env.control.refresh();
    await settle();
    expect(env.store.load(env.open.id)!.wall.width).toBe(200);
    expect(JSON.parse(await readText((await env.folder.read('Open one', 'project.json'))!)).project.wall.width).toBe(200);
    expect(env.reopen).toHaveBeenCalledTimes(1);
    expect(env.reopen.mock.calls[0][0].wall.width).toBe(200);
    const copy = env.store.list().find((s) => s.name.startsWith('Open one (conflict copy '));
    expect(copy).toBeTruthy();
    expect(env.store.load(copy!.id)!.wall.width).toBe(150);
    expect(env.notify.mock.calls.at(-1)![0]).toContain(`Kept both versions of “Open one”: your changes are in “${copy!.name}”.`);
    expect(await env.folder.listDirs()).toContain(copy!.name);
  });

  it('a save with no edits during a scan (selection only) makes no conflict copy', async () => {
    const { env, atWrite } = await afterImportSetup();
    let r: unknown = 'not run';
    atWrite(() => {
      env.open.selectedFrameId = 'another';
      r = env.control.persist(env.open);
    });
    await env.control.refresh();
    await settle();
    expect(r).toBeNull();
    expect(env.store.list().some((s) => s.name.includes('conflict copy'))).toBe(false);
    expect(env.store.load(env.open.id)!.wall.width).toBe(200);
    expect(env.reopen).toHaveBeenCalledTimes(1);
    expect(env.notify).not.toHaveBeenCalled();
  });

  it('when the conflict copy cannot be saved, the edits stay open and the owner is told', async () => {
    const { env, atWrite } = await afterImportSetup();
    let r: unknown;
    atWrite(() => {
      env.open.wall.width = 150;
      const save = env.store.save;
      env.store.save = () => ({ ok: false, reason: 'quota' });
      r = env.control.persist(env.open);
      env.store.save = save;
    });
    await env.control.refresh();
    expect(r).toEqual({ ok: false, reason: 'quota' });
    expect(env.reopen).not.toHaveBeenCalled();
    expect(env.store.load(env.open.id)!.wall.width).toBe(200);
    expect(env.notify).toHaveBeenCalled();
    expect(env.notify.mock.calls.at(-1)![0]).toContain('Open one');
  });

  // ---------- 0.5.1 follow-ups ----------

  it('B1: a copy kept after a failed one switches the app to the copy, so later edits make no more copies', async () => {
    const { env, atWrite } = await afterImportSetup();
    const save = env.store.save;
    atWrite(() => {
      env.open.wall.width = 150;
      env.store.save = () => ({ ok: false, reason: 'quota' });
      env.control.persist(env.open); // the copy can't be saved: held
      env.store.save = save;
    });
    await env.control.refresh();
    expect(env.reopen).not.toHaveBeenCalled();
    // Space was freed; the save timer fires again. No sync reopen follows, so the app must switch to the copy.
    const r = env.control.persist(env.open);
    expect(r).toEqual({ ok: true });
    const copies = env.store.list().filter((s) => s.name.startsWith('Open one (conflict copy '));
    expect(copies).toHaveLength(1);
    expect(env.reopen).toHaveBeenCalledTimes(1);
    const opened = env.reopen.mock.calls[0][0] as Project;
    expect(opened.id).toBe(copies[0].id);
    expect(opened.wall.width).toBe(150);
    expect(opened.updatedAt).toBe(env.store.load(copies[0].id)!.updatedAt);
  });

  it('B1: a copy kept after Disconnect stopped the scan switches the app to the copy', async () => {
    const { env, atWrite } = await afterImportSetup();
    atWrite(() => {
      void env.control.disconnect();
      env.open.wall.width = 150;
      env.control.persist(env.open);
    });
    await env.control.refresh();
    await settle();
    const copy = env.store.list().find((s) => s.name.startsWith('Open one (conflict copy '));
    expect(copy).toBeTruthy();
    expect(env.store.load(env.open.id)!.wall.width).toBe(200);
    expect(env.reopen).toHaveBeenCalledTimes(1);
    expect(env.reopen.mock.calls[0][0].id).toBe(copy!.id);
    expect(env.reopen.mock.calls[0][0].wall.width).toBe(150);
  });

  it('B1: a copy kept during a scan that Disconnect then stopped switches the app to the copy', async () => {
    const { env, atWrite } = await afterImportSetup();
    atWrite(() => {
      env.open.wall.width = 150;
      env.control.persist(env.open); // the scan is still current: its announce would reopen
      void env.control.disconnect(); // ...but it never runs
    });
    await env.control.refresh();
    await settle();
    const copy = env.store.list().find((s) => s.name.startsWith('Open one (conflict copy '));
    expect(copy).toBeTruthy();
    expect(env.reopen).toHaveBeenCalledTimes(1);
    expect(env.reopen.mock.calls[0][0].id).toBe(copy!.id);
  });

  for (const how of ['disconnect', 'choose'] as const) {
    it(`B2: after ${how}, the old connection's queued saves never reach the old folder or the sync state`, async () => {
      const newFolder = memoryFolder();
      const handles = fakeHandles({ saved: 'Frame Designer', perm: 'granted', pick: 'New folder' });
      const env = setup(handles, undefined, { folderFor: (hd) => (hd.name === 'New folder' ? newFolder : env.folder) });
      const other = saveProject(env.store, 'Smith dining room');
      await env.control.start();
      await settle();
      const widthOf = async (dir: string) => JSON.parse(await readText((await env.folder.read(dir, 'project.json'))!)).project.wall.width;
      const smithBefore = await widthOf('Smith dining room');
      // The first queued write blocks until released; a second save waits behind it.
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      const write = env.folder.write.bind(env.folder);
      let blocked = false;
      env.folder.write = async (dir, file, data) => {
        if (!blocked) { blocked = true; await gate; }
        return write(dir, file, data);
      };
      const open = env.store.load(env.open.id)!;
      open.wall.width = 222;
      env.control.persist(open);
      const smith = env.store.load(other.id)!;
      smith.wall.width = 333;
      env.control.persist(smith);
      await settle();
      vi.spyOn(window, 'confirm').mockReturnValue(false);
      const done = how === 'disconnect' ? env.control.disconnect() : env.control.choose();
      release();
      await done;
      await settle();
      expect(await widthOf('Smith dining room')).toBe(smithBefore);
      expect(readSync()).toEqual({});
      expect(await newFolder.listDirs()).toEqual([]);
    });
  }

  describe('a moved or renamed folder', () => {
    const buttons = (env: ReturnType<typeof setup>) => [...env.control.status.querySelectorAll('button')].map((b) => b.textContent);

    it('Reconnect says the folder is missing and offers Find folder…', async () => {
      const handles = fakeHandles({ saved: 'Frame Designer', perm: 'prompt', ask: 'granted', gone: true });
      const env = setup(handles);
      await env.control.start();
      await env.control.reconnect();
      expect(env.control.state()).toBe('lost');
      expect(env.control.status.textContent).toContain('Folder not found');
      expect(buttons(env)).toEqual(['Find folder…']);
      expect(env.notify).toHaveBeenCalledWith(expect.stringMatching(/moved or renamed/));
      expect(await env.folder.listDirs()).toEqual([]);
    });

    it('a permission request that throws NotFoundError also counts as missing', async () => {
      const handles = fakeHandles({ saved: 'Frame Designer', perm: 'prompt' });
      handles.permission.mockImplementation(async (_h, ask) => {
        if (ask) throw new DOMException('gone', 'NotFoundError');
        return 'prompt';
      });
      const env = setup(handles);
      await env.control.start();
      await env.control.reconnect();
      expect(env.control.state()).toBe('lost');
    });

    it('start finds a granted but missing folder lost, without syncing', async () => {
      const handles = fakeHandles({ saved: 'Frame Designer', gone: true });
      const env = setup(handles);
      await env.control.start();
      expect(env.control.state()).toBe('lost');
      expect(await env.folder.listDirs()).toEqual([]);
    });

    it('Find folder… picks the folder in its new place and keeps its projects', async () => {
      const handles = fakeHandles({ saved: 'Frame Designer', gone: true, pick: 'Frame Designer' });
      const env = setup(handles);
      await diskProject(env.folder, 'Butcher Landscapes');
      await env.control.start();
      handles.reachable.mockResolvedValue(true);
      vi.spyOn(window, 'confirm').mockReturnValue(false);
      [...env.control.status.querySelectorAll('button')].find((b) => b.textContent === 'Find folder…')!.click();
      await settle();
      expect(handles.pickFolder).toHaveBeenCalled();
      expect(env.control.state()).toBe('saved');
      expect(env.store.list().map((x) => x.name)).toContain('Butcher Landscapes');
    });
  });

  it('B3: reconnect asks for permission before awaiting anything (it needs the click)', async () => {
    const handles = fakeHandles({ saved: 'Frame Designer', perm: 'prompt', ask: 'granted' });
    const env = setup(handles);
    await env.control.start();
    handles.permission.mockClear();
    const p = env.control.reconnect();
    expect(handles.permission).toHaveBeenCalledWith(expect.anything(), true);
    await p;
    expect(env.control.state()).toBe('saved');
  });

  it('B4: a held project does not stop a different open project from taking the folder version', async () => {
    const { env, atWrite } = await afterImportSetup();
    atWrite(() => {
      env.open.wall.width = 150;
      const save = env.store.save;
      env.store.save = () => ({ ok: false, reason: 'quota' });
      env.control.persist(env.open);
      env.store.save = save;
    });
    await env.control.refresh();
    expect(env.reopen).not.toHaveBeenCalled();
    // The owner opens another project, which then changes on disk.
    const later = env.store.list().find((s) => s.name === 'Later one')!;
    env.show(env.store.load(later.id)!);
    await settle();
    const json = JSON.parse(await readText((await env.folder.read('Later one', 'project.json'))!));
    json.project.wall.width = 260;
    await env.folder.write('Later one', 'project.json', JSON.stringify(json));
    await env.control.refresh();
    expect(env.reopen).toHaveBeenCalledTimes(1);
    expect(env.reopen.mock.calls[0][0].id).toBe(later.id);
    expect(env.reopen.mock.calls[0][0].wall.width).toBe(260);
  });

  it('B5: putBack rejects when the write fails, after marking the folder broken', async () => {
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'granted' }));
    await env.control.start();
    await env.folder.retire('Open one');
    await env.control.refresh();
    expect(env.control.missing(env.open.id)).toBe(true);
    env.folder.failing = true;
    await expect(env.control.putBack(env.open.id)).rejects.toThrow();
    expect(env.control.state()).toBe('error');
  });

  it('B6: names the conflict copy the sync made, not another new project with a similar name', async () => {
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'granted' }));
    await env.control.start();
    const json = JSON.parse(await readText((await env.folder.read('Open one', 'project.json'))!));
    json.project.wall.width = 210;
    await env.folder.write('Open one', 'project.json', JSON.stringify(json));
    await diskProject(env.folder, 'Open one (conflict copy 1999-01-01)');
    await settle();
    const mine = env.store.load(env.open.id)!;
    mine.wall.width = 190;
    env.store.save(mine);
    const r = await env.control.refresh();
    expect(r!.conflictCopies).toHaveLength(1);
    const copyName = env.store.load(r!.conflictCopies[0].copy)!.name;
    expect(copyName).not.toBe('Open one (conflict copy 1999-01-01)');
    const text = env.notify.mock.calls.at(-1)![0] as string;
    expect(text).toContain(`Kept both versions of “Open one”: your changes are in “${copyName}”.`);
  });

  it('B7: projects the sync skipped are named once, and the status still says saved', async () => {
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'granted' }));
    await env.folder.write('Broken', 'project.json', '{ not json');
    const lost = defaultProject('wall');
    lost.name = 'Jones hall';
    lost.frames[0].art.imageKey = 'gone';
    await env.folder.write('Jones hall', 'project.json', toFolderJson(lost, planFiles(lost, { gone: 'image/jpeg' })));
    await env.control.start();
    expect(env.control.state()).toBe('saved');
    expect(env.control.status.textContent).toContain('Saved to folder');
    const texts = env.notify.mock.calls.map((c) => c[0] as string).filter((t) => t.includes("Couldn't sync"));
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("Couldn't sync folder “Broken” and “Jones hall” — their files couldn't be read. The rest are up to date.");
  });

  it('B7: one skipped folder gets a singular notice', async () => {
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'granted' }));
    await env.folder.write('Broken', 'project.json', '{ not json');
    await env.control.start();
    expect(env.notify).toHaveBeenCalledTimes(1);
    expect(env.notify.mock.calls[0][0]).toBe("Couldn't sync folder “Broken” — its files couldn't be read. The rest are up to date.");
  });

  it('B8: a selection-only change is kept in the browser without a new stamp or a folder write', async () => {
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'granted' }));
    await env.control.start();
    await settle();
    const disk = async () => readText((await env.folder.read('Open one', 'project.json'))!);
    const before = await disk();
    const loaded = env.store.load(env.open.id)!;
    const stamp = loaded.updatedAt;
    const write = vi.spyOn(env.folder, 'write');
    await settle();
    loaded.selectedFrameId = 'another';
    expect(env.control.persist(loaded)).toEqual({ ok: true });
    const stored = env.store.load(env.open.id)!;
    expect(stored.selectedFrameId).toBe('another');
    expect(stored.updatedAt).toBe(stamp);
    expect(env.store.list().find((s) => s.id === env.open.id)!.updatedAt).toBe(stamp);
    await settle();
    await env.control.refresh();
    expect(write).not.toHaveBeenCalled();
    expect(await disk()).toBe(before);
    // A real edit after it is saved and written as usual.
    loaded.wall.width = 199;
    expect(env.control.persist(loaded)).toEqual({ ok: true });
    expect(env.store.load(env.open.id)!.updatedAt).not.toBe(stamp);
    await settle();
    expect(JSON.parse(await disk()).project.wall.width).toBe(199);
  });

  // ---------- review fixes ----------

  /** Connected, with the app's flush (persist, reporting failure); `fails(p)` makes the browser save of p fail. */
  async function failedSaveSetup(fails: (p: Project, open: Project) => boolean) {
    const flush = vi.fn((): boolean => { const r = env.control.persist(env.open); return !r || r.ok; });
    const env = setup(fakeHandles({ saved: 'Frame Designer', perm: 'granted' }), undefined, { flush });
    await env.control.start();
    await settle();
    const save = env.store.save;
    env.store.save = (p, o) => (fails(p, env.open) ? { ok: false, reason: 'quota' } : save(p, o));
    // The owner edits; the app's timer save fails (storage full), so the edits are only in memory.
    env.open.wall.width = 150;
    expect(env.control.persist(env.open)).toEqual({ ok: false, reason: 'quota' });
    // Another device changes the project in the folder.
    const json = JSON.parse(await readText((await env.folder.read('Open one', 'project.json'))!));
    json.project.wall.width = 200;
    await env.folder.write('Open one', 'project.json', JSON.stringify(json));
    return env;
  }

  it('review 2: edits whose browser save failed are kept as a copy when the folder version arrives', async () => {
    const env = await failedSaveSetup((p, open) => p === open);
    await env.control.refresh();
    expect(env.store.load(env.open.id)!.wall.width).toBe(200);
    const copy = env.store.list().find((s) => s.name.startsWith('Open one (conflict copy '));
    expect(copy).toBeTruthy();
    expect(env.store.load(copy!.id)!.wall.width).toBe(150);
  });

  it('review 2: edits whose browser save failed are never replaced by the folder version', async () => {
    const env = await failedSaveSetup((p) => p.wall.width === 150);
    await env.control.refresh();
    expect(env.reopen).not.toHaveBeenCalled();
    expect(env.open.wall.width).toBe(150);
    expect(env.notify.mock.calls.at(-1)![0]).toContain("Couldn't keep your changes to “Open one” as a copy");
  });

  it('review 4: a copy kept during a scan that then failed switches the app to the copy', async () => {
    const { env, atWrite } = await afterImportSetup();
    atWrite(() => {
      env.open.wall.width = 150;
      env.control.persist(env.open); // a copy, left for the scan's announce to reopen
      throw new SyncStopped(); // ...but syncAll rejects, so announce never runs
    });
    await env.control.refresh();
    const copy = env.store.list().find((s) => s.name.startsWith('Open one (conflict copy '));
    expect(copy).toBeTruthy();
    expect(env.reopen).toHaveBeenCalledTimes(1);
    expect(env.reopen.mock.calls[0][0].id).toBe(copy!.id);
  });
});
