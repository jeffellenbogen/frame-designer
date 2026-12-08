import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createFolderControl } from '../src/ui/folderControl';
import { memoryFolder } from '../src/folder/projectFolder';
import { planFiles, toFolderJson } from '../src/folder/format';
import { readSync } from '../src/folder/syncState';
import { readText } from '../src/folder/syncPlan';
import { createStore } from '../src/model/store';
import { createPhotoStore } from '../src/model/photoStore';
import { defaultProject } from '../src/model/defaults';
import type { Project } from '../src/model/types';
import type * as Handles from '../src/folder/handle';

type Perm = 'granted' | 'denied' | 'prompt';

/** A stand-in for the handle module: a saved handle, a picker and permission answers set by the test. */
function fakeHandles(opts: { supported?: boolean; saved?: string | null; perm?: Perm; ask?: Perm; pick?: string | null } = {}) {
  const handle = (name: string) => ({ name, kind: 'directory' }) as unknown as FileSystemDirectoryHandle;
  let saved: FileSystemDirectoryHandle | null = opts.saved ? handle(opts.saved) : null;
  const h = {
    folderSupported: vi.fn(() => opts.supported ?? true),
    pickFolder: vi.fn(async () => (opts.pick === null ? null : handle(opts.pick ?? 'Frame Designer'))),
    savedHandle: vi.fn(async () => saved),
    saveHandle: vi.fn(async (x: FileSystemDirectoryHandle | null) => { saved = x; }),
    permission: vi.fn(async (_h: FileSystemDirectoryHandle, ask: boolean): Promise<Perm> => (ask ? opts.ask ?? 'granted' : opts.perm ?? 'granted')),
  };
  return h as typeof h & typeof Handles;
}

function setup(handles: ReturnType<typeof fakeHandles>, current?: Project) {
  const store = createStore(localStorage);
  const photos = createPhotoStore(new IDBFactory());
  const folder = memoryFolder();
  const open = current ?? defaultProject('wall');
  if (!current) { open.name = 'Open one'; store.save(open); }
  const reopen = vi.fn();
  const notify = vi.fn();
  const control = createFolderControl({
    store, photos, current: () => open, reopen, notify, handles, folderFor: () => folder,
  });
  return { store, photos, folder, open, reopen, notify, control };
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
    await settle();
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
});
