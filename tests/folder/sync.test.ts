import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createFolderSync, SyncStopped } from '../../src/folder/sync';
import { readSync, writeSync, clearSync } from '../../src/folder/syncState';
import { memoryFolder } from '../../src/folder/projectFolder';
import { fromFolderJson, planFiles, toFolderJson } from '../../src/folder/format';
import { createStore } from '../../src/model/store';
import { createPhotoStore } from '../../src/model/photoStore';
import { defaultFrame, defaultProject } from '../../src/model/defaults';
import type { Project } from '../../src/model/types';

function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => Array.from(m.keys())[i] ?? null,
    removeItem: (k) => { m.delete(k); },
    setItem: (k, v) => { m.set(k, String(v)); },
  };
}

const bytes = (b: Blob): Promise<Uint8Array> =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(b);
  });
const text = async (b: Blob | null): Promise<string> => new TextDecoder().decode(await bytes(b!));
const tick = () => new Promise((r) => setTimeout(r, 5));

function setup() {
  const folder = memoryFolder();
  const storage = memStorage();
  const store = createStore(storage);
  const photos = createPhotoStore(new IDBFactory());
  const sync = createFolderSync({ folder, store, photos, now: () => new Date(2026, 11, 7, 12) });
  return { folder, storage, store, photos, sync };
}
type Env = ReturnType<typeof setup>;

/** A room project with a photo, an outline and one framed artwork, saved to the browser copy. */
async function roomProject(env: Env, name = 'Smith', photo: Blob = new Blob(['room-bytes'], { type: 'image/jpeg' })): Promise<Project> {
  const p = defaultProject('room');
  p.name = name;
  const key = await env.photos.put(photo);
  const mask = await env.photos.put(new Blob(['mask-bytes'], { type: 'image/png' }));
  p.room = { photo: { key, width: 4, height: 3 }, wallHeight: 92.5, leftWidth: 144, rightWidth: 94, focal35: 26, lines: {}, mask };
  p.frames = [defaultFrame()];
  p.frames[0].art.imageKey = await env.photos.put(new Blob(['art-bytes'], { type: 'image/jpeg' }));
  expect(env.store.save(p)).toEqual({ ok: true });
  return p;
}

async function diskJson(env: Env, dir: string) {
  return JSON.parse(await text(await env.folder.read(dir, 'project.json')));
}
async function editDiskJson(env: Env, dir: string, edit: (project: Record<string, unknown>) => void) {
  const data = await diskJson(env, dir);
  edit(data.project);
  await env.folder.write(dir, 'project.json', JSON.stringify(data, null, 2));
}
const names = async (env: Env, dir: string) => (await env.folder.listFiles(dir)).map((f) => f.name).sort();

beforeEach(() => localStorage.clear());

describe('folder sync', () => {
  it('first save writes project.json and photo files', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    expect(await names(env, 'Smith')).toEqual(['art - Frame 1.jpg', 'outline.png', 'project.json', 'room.jpg']);
    const { project, files } = fromFolderJson(await text(await env.folder.read('Smith', 'project.json')));
    expect(project.id).toBe(p.id);
    expect(project.updatedAt).toBe(env.store.load(p.id)!.updatedAt);
    expect(files.room).toBe('room.jpg');
    expect(await text(await env.folder.read('Smith', 'art - Frame 1.jpg'))).toBe('art-bytes');
    const rec = readSync()[p.id];
    expect(rec.dir).toBe('Smith');
    expect(rec.updatedAt).toBe(env.store.load(p.id)!.updatedAt);
    expect(rec.files['room.jpg'].key).toBe(p.room!.photo.key);
  });

  it('room photo is written byte-identical', async () => {
    const env = setup();
    const raw = new Uint8Array(12 * 1024 * 1024);
    for (let i = 0; i < raw.length; i += 65536) crypto.getRandomValues(raw.subarray(i, i + 65536));
    const p = await roomProject(env, 'Big', new Blob([raw], { type: 'image/jpeg' }));
    await env.sync.save(p);
    const out = await bytes((await env.folder.read('Big', 'room.jpg'))!);
    expect(out.length).toBe(raw.length);
    expect(out.every((b, i) => b === raw[i])).toBe(true);
  }, 30000);

  it('a project added in the folder is imported', async () => {
    const env = setup();
    const other = setup(); // another computer
    const p = await roomProject(other, 'From Finder');
    const files = planFiles(p, { [p.room!.photo.key]: 'image/jpeg', [p.room!.mask!]: 'image/png', [p.frames[0].art.imageKey!]: 'image/jpeg' });
    await env.folder.write('From Finder', 'project.json', toFolderJson(p, files));
    await env.folder.write('From Finder', 'room.jpg', new Blob(['room-bytes'], { type: 'image/jpeg' }));
    await env.folder.write('From Finder', 'outline.png', new Blob(['mask-bytes'], { type: 'image/png' }));
    await env.folder.write('From Finder', 'art - Frame 1.jpg', new Blob(['art-bytes'], { type: 'image/jpeg' }));

    const r = await env.sync.syncAll();
    expect(r.ok).toBe(true);
    expect(r.imported).toEqual([p.id]);
    const got = env.store.load(p.id)!;
    expect(got.name).toBe('From Finder');
    expect(await text(await env.photos.get(got.room!.photo.key))).toBe('room-bytes');
    expect(await text(await env.photos.get(got.room!.mask!))).toBe('mask-bytes');
    expect(await text(await env.photos.get(got.frames[0].art.imageKey!))).toBe('art-bytes');
    expect(readSync()[p.id].dir).toBe('From Finder');
    // A second scan finds nothing to do.
    expect(await env.sync.syncAll()).toMatchObject({ ok: true, imported: [], updated: [], written: [], conflicts: [] });
  });

  it('a folder edit replaces the browser copy', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await editDiskJson(env, 'Smith', (j) => { (j.wall as { width: number }).width = 321; });
    const r = await env.sync.syncAll();
    expect(r.updated).toEqual([p.id]);
    const got = env.store.load(p.id)!;
    expect(got.wall.width).toBe(321);
    expect(got.room!.photo.key).toBe(p.room!.photo.key); // unchanged photo keeps its key
    expect(readSync()[p.id].updatedAt).toBe(got.updatedAt);
  });

  it('a hand-replaced photo counts as a folder edit', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await env.folder.write('Smith', 'room.jpg', new Blob(['a different room photo'], { type: 'image/jpeg' }));
    const r = await env.sync.syncAll();
    expect(r.updated).toEqual([p.id]);
    expect(await text(await env.photos.get(env.store.load(p.id)!.room!.photo.key))).toBe('a different room photo');
  });

  it('an app edit is written', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await tick();
    p.wall.width = 200;
    env.store.save(p);
    const r = await env.sync.syncAll();
    expect(r.written).toEqual([p.id]);
    expect((await diskJson(env, 'Smith')).project.wall.width).toBe(200);
    expect(readSync()[p.id].updatedAt).toBe(env.store.load(p.id)!.updatedAt);
  });

  it('both changed keeps both', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await editDiskJson(env, 'Smith', (j) => { j.name = 'Disk name'; });
    await tick();
    p.wall.width = 200;
    env.store.save(p);
    const r = await env.sync.syncAll();
    expect(r.ok).toBe(true);
    expect(r.conflicts).toEqual([p.id]);
    expect(env.store.load(p.id)!.name).toBe('Disk name');
    const copy = env.store.list().find((s) => s.name === 'Smith (conflict copy 2026-12-07)')!;
    expect(copy).toBeTruthy();
    expect(env.store.load(copy.id)!.wall.width).toBe(200);
    const copyDir = readSync()[copy.id].dir;
    expect((await diskJson(env, copyDir)).project.id).toBe(copy.id);
    expect((await diskJson(env, 'Smith')).project.name).toBe('Disk name'); // disk version untouched
  });

  it('a deleted folder marks the project missing and keeps it', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await env.folder.retire('Smith');
    const r = await env.sync.syncAll();
    expect(r.missing).toEqual([p.id]);
    expect(env.store.load(p.id)).not.toBeNull();
    expect(readSync()[p.id].missing).toBe(true);
  });

  it('putBack writes it again', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await env.folder.retire('Smith');
    await env.sync.syncAll();
    await env.sync.putBack(p.id);
    expect(await names(env, 'Smith')).toEqual(['art - Frame 1.jpg', 'outline.png', 'project.json', 'room.jpg']);
    expect(readSync()[p.id].missing).toBeFalsy();
    expect((await env.sync.syncAll()).missing).toEqual([]);
  });

  it('forget drops the record of a missing project', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await env.folder.retire('Smith');
    await env.sync.syncAll();
    env.sync.forget(p.id);
    expect(readSync()[p.id]).toBeUndefined();
  });

  it('unreadable folder changes nothing', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await tick();
    p.wall.width = 200;
    env.store.save(p);
    const before = JSON.stringify(readSync());
    const storeBefore = JSON.stringify(env.store.list());
    env.folder.failing = true;
    const r = await env.sync.syncAll();
    expect(r.ok).toBe(false);
    expect(JSON.stringify(readSync())).toBe(before);
    expect(JSON.stringify(env.store.list())).toBe(storeBefore);
    env.folder.failing = false;
    expect((await diskJson(env, 'Smith')).project.wall.width).not.toBe(200);
  });

  it('duplicate ids become two projects', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    for (const f of await env.folder.listFiles('Smith')) {
      await env.folder.write('Smith copy', f.name, (await env.folder.read('Smith', f.name))!);
    }
    const r = await env.sync.syncAll();
    expect(r.ok).toBe(true);
    expect(env.store.list()).toHaveLength(2);
    expect((await diskJson(env, 'Smith')).project.id).toBe(p.id);
    const newId = (await diskJson(env, 'Smith copy')).project.id;
    expect(newId).not.toBe(p.id);
    expect(r.imported).toEqual([newId]);
    expect(readSync()[newId].dir).toBe('Smith copy');
    expect(readSync()[p.id].dir).toBe('Smith');
    expect((await env.sync.syncAll()).imported).toEqual([]);
  });

  it('a folder renamed in Finder is matched by id', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await env.folder.renameDir('Smith', 'Smith 2025');
    const r = await env.sync.syncAll();
    expect(r).toMatchObject({ ok: true, imported: [], missing: [] });
    expect(readSync()[p.id].dir).toBe('Smith 2025');
    expect(env.store.list()).toHaveLength(1);
  });

  it('a broken project.json is skipped and left untouched', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await env.folder.write('Smith', 'project.json', '{ broken');
    await tick();
    p.wall.width = 200;
    env.store.save(p);
    const r = await env.sync.syncAll();
    expect(r).toMatchObject({ ok: true, missing: [], written: [], updated: [] });
    expect(await text(await env.folder.read('Smith', 'project.json'))).toBe('{ broken');
    await env.sync.save(env.store.load(p.id)!);
    expect(await text(await env.folder.read('Smith', 'project.json'))).toBe('{ broken');
    expect(env.store.load(p.id)).not.toBeNull();
    expect(readSync()[p.id].missing).toBeFalsy();
  });

  it('save leaves a project.json changed on disk for the next sync', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await editDiskJson(env, 'Smith', (j) => { j.name = 'Disk name'; });
    await tick();
    p.wall.width = 200;
    env.store.save(p);
    await env.sync.save(p);
    expect((await diskJson(env, 'Smith')).project.name).toBe('Disk name');
    expect((await env.sync.syncAll()).conflicts).toEqual([p.id]);
  });

  it('queued saves end with the last state', async () => {
    const env = setup();
    const p = await roomProject(env);
    const calls = [101, 102, 103].map((w) => {
      p.wall.width = w;
      env.store.save(p);
      return env.sync.save(p);
    });
    await Promise.all(calls);
    expect((await diskJson(env, 'Smith')).project.wall.width).toBe(103);
    expect(await env.folder.listDirs()).toEqual(['Smith']);
  });

  it('a failed save does not stop later ones', async () => {
    const env = setup();
    const p = await roomProject(env);
    env.folder.failing = true;
    const first = env.sync.save(p);
    first.catch(() => { env.folder.failing = false; });
    const second = env.sync.save(p);
    await expect(first).rejects.toThrow();
    await second;
    expect(await names(env, 'Smith')).toContain('project.json');
  });

  it('rename onto a taken name', async () => {
    const env = setup();
    const a = await roomProject(env, 'A');
    const b = await roomProject(env, 'B');
    await env.sync.save(a);
    await env.sync.save(b);
    const aFiles = await names(env, 'A');
    const aJson = await text(await env.folder.read('A', 'project.json'));
    b.name = 'A';
    env.store.save(b);
    await env.sync.save(b);
    expect((await env.folder.listDirs()).sort()).toEqual(['A', 'A (2)']);
    expect(readSync()[b.id].dir).toBe('A (2)');
    expect(await names(env, 'A')).toEqual(aFiles);
    expect(await text(await env.folder.read('A', 'project.json'))).toBe(aJson);
    expect((await diskJson(env, 'A (2)')).project.id).toBe(b.id);
    // Saving again keeps its folder.
    await env.sync.save(b);
    expect(readSync()[b.id].dir).toBe('A (2)');
  });

  it('remove retires the folder', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await env.sync.remove(p.id);
    expect(await env.folder.listDirs()).toEqual([]);
    expect(env.folder.peekDeleted('Smith/project.json')).not.toBeNull();
    expect(env.folder.peekDeleted('Smith/room.jpg')).not.toBeNull();
    expect(readSync()[p.id]).toBeUndefined();
  });

  it('a replaced room photo retires the old file', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    p.room!.photo.key = await env.photos.put(new Blob(['new-room'], { type: 'image/jpeg' }));
    env.store.save(p);
    await env.sync.save(p);
    expect(await text(await env.folder.read('Smith', 'room.jpg'))).toBe('new-room');
    expect(await text(env.folder.peekDeleted('Smith room.jpg'))).toBe('room-bytes');
    expect(readSync()[p.id].files['room.jpg'].key).toBe(p.room!.photo.key);
  });

  it('a renamed frame renames its art file', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    p.frames[0].name = 'Big one';
    env.store.save(p);
    await env.sync.save(p);
    expect(await names(env, 'Smith')).toEqual(['art - Big one.jpg', 'outline.png', 'project.json', 'room.jpg']);
    expect(await text(env.folder.peekDeleted('Smith art - Frame 1.jpg'))).toBe('art-bytes');
  });

  it('a renamed art file whose bytes only exist on disk is read into memory before the old file is retired', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await env.photos.remove(p.frames[0].art.imageKey!); // the bytes are only in the folder now
    // A disk File, like the real folder's, can't be read once its file has moved to Deleted projects.
    class DiskFile extends Blob {
      gone = false;
      override arrayBuffer(): Promise<ArrayBuffer> {
        return this.gone ? Promise.reject(new DOMException('moved', 'NotReadableError')) : super.arrayBuffer();
      }
    }
    const opened: { dir: string; file: string; f: DiskFile }[] = [];
    const read = env.folder.read.bind(env.folder);
    const retire = env.folder.retire.bind(env.folder);
    env.folder.read = async (dir, file) => {
      const b = await read(dir, file);
      if (!b) return b;
      const f = new DiskFile([b], { type: b.type });
      opened.push({ dir, file, f });
      return f;
    };
    env.folder.retire = async (dir, file) => {
      await retire(dir, file);
      for (const o of opened) if (o.dir === dir && (file === undefined || o.file === file)) o.f.gone = true;
    };
    p.frames[0].name = 'Big one';
    env.store.save(p);
    await env.sync.save(p);
    env.folder.read = read;
    env.folder.retire = retire;
    expect(await names(env, 'Smith')).toEqual(['art - Big one.jpg', 'outline.png', 'project.json', 'room.jpg']);
    expect(await text(await env.folder.read('Smith', 'art - Big one.jpg'))).toBe('art-bytes');
    expect(readSync()[p.id].files['art - Big one.jpg']).toBeTruthy();
  });

  it('copyAll writes only projects without a record', async () => {
    const env = setup();
    const a = await roomProject(env, 'A');
    await env.sync.save(a);
    await roomProject(env, 'B');
    const dirsBefore = await env.folder.listDirs();
    expect(dirsBefore).toEqual(['A']);
    expect(await env.sync.copyAll()).toBe(1);
    expect((await env.folder.listDirs()).sort()).toEqual(['A', 'B']);
  });

  it('never-synced projects are written by syncAll', async () => {
    const env = setup();
    const p = await roomProject(env);
    const r = await env.sync.syncAll();
    expect(r.written).toEqual([p.id]);
    expect(await names(env, 'Smith')).toContain('project.json');
  });

  it('syncAll leaves skipped never-synced projects out; copyAll still writes them', async () => {
    const env = setup();
    const p = await roomProject(env);
    const sync = createFolderSync({ folder: env.folder, store: env.store, photos: env.photos, skip: (id) => id === p.id });
    expect((await sync.syncAll()).written).toEqual([]);
    expect(await env.folder.listDirs()).toEqual([]);
    expect(await sync.copyAll()).toBe(1);
    expect(await env.folder.listDirs()).toEqual(['Smith']);
  });

  it('after sync state is cleared, a project already in the folder is matched, not duplicated', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    clearSync();
    const r = await env.sync.syncAll();
    expect(r).toMatchObject({ ok: true, conflicts: [], written: [], imported: [] });
    expect(await env.folder.listDirs()).toEqual(['Smith']);
    expect(env.store.list()).toHaveLength(1);
    expect(await env.sync.copyAll()).toBe(0);
    expect(await env.folder.listDirs()).toEqual(['Smith']);
  });

  it('after sync state is cleared, differing copies are both kept', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    clearSync();
    await tick();
    p.wall.width = 200;
    env.store.save(p);
    const r = await env.sync.syncAll();
    expect(r.conflicts).toEqual([p.id]);
    expect(env.store.list()).toHaveLength(2);
  });

  it('a photo file removed in Finder is not a folder edit and is written again', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await env.folder.retire('Smith', 'outline.png');
    expect(await env.sync.syncAll()).toMatchObject({ ok: true, updated: [], conflicts: [] });
    await tick();
    p.wall.width = 200;
    env.store.save(p);
    await env.sync.save(p);
    expect(await text(await env.folder.read('Smith', 'outline.png'))).toBe('mask-bytes');
  });

  it('an app edit made during a scan is not overwritten by a folder edit', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await env.folder.write('Smith', 'room.jpg', new Blob(['a different room photo'], { type: 'image/jpeg' }));
    await tick();
    const read = env.folder.read.bind(env.folder);
    let edit: (() => void) | null = () => {
      p.wall.width = 222;
      env.store.save(p);
    };
    env.folder.read = async (dir, file) => {
      const out = await read(dir, file);
      if (file === 'room.jpg' && edit) { edit(); edit = null; }
      return out;
    };
    const r = await env.sync.syncAll();
    env.folder.read = read;
    expect(r.conflicts).toEqual([p.id]);
    expect(r.updated).toEqual([]);
    const widths = env.store.list().map((s) => env.store.load(s.id)!.wall.width);
    expect(widths).toContain(222);
  });

  it('an app edit made while a scan stores photos is not overwritten', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await env.folder.write('Smith', 'room.jpg', new Blob(['a different room photo'], { type: 'image/jpeg' }));
    await tick();
    const put = env.photos.put.bind(env.photos);
    let edit: (() => void) | null = () => {
      p.wall.width = 222;
      env.store.save(p);
    };
    env.photos.put = async (b) => {
      const key = await put(b);
      if (edit) { edit(); edit = null; }
      return key;
    };
    const r = await env.sync.syncAll();
    env.photos.put = put;
    expect(r.conflicts).toEqual([p.id]);
    expect(r.updated).toEqual([]);
    const widths = env.store.list().map((s) => env.store.load(s.id)!.wall.width);
    expect(widths).toContain(222);
  });

  it('a conflict copy includes an app edit made while the scan stores photos', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await editDiskJson(env, 'Smith', (j) => { j.name = 'Disk name'; });
    await env.folder.write('Smith', 'room.jpg', new Blob(['a different room photo'], { type: 'image/jpeg' }));
    await tick();
    p.wall.width = 200;
    env.store.save(p);
    const put = env.photos.put.bind(env.photos);
    let edit: (() => void) | null = () => {
      p.wall.width = 333;
      env.store.save(p);
    };
    env.photos.put = async (b) => {
      const key = await put(b);
      if (edit) { edit(); edit = null; }
      return key;
    };
    const r = await env.sync.syncAll();
    env.photos.put = put;
    expect(r.conflicts).toEqual([p.id]);
    expect(env.store.load(p.id)!.name).toBe('Disk name');
    const copy = env.store.list().find((s) => s.name === 'Smith (conflict copy 2026-12-07)')!;
    expect(env.store.load(copy.id)!.wall.width).toBe(333);
  });

  it('a both-changed project deleted from the browser during a scan takes the disk version', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await editDiskJson(env, 'Smith', (j) => { j.name = 'Disk name'; });
    await env.folder.write('Smith', 'room.jpg', new Blob(['a different room photo'], { type: 'image/jpeg' }));
    await tick();
    p.wall.width = 200;
    env.store.save(p);
    const read = env.folder.read.bind(env.folder);
    let edit: (() => void) | null = () => env.store.remove(p.id);
    env.folder.read = async (dir, file) => {
      const out = await read(dir, file);
      if (file === 'room.jpg' && edit) { edit(); edit = null; }
      return out;
    };
    const r = await env.sync.syncAll();
    env.folder.read = read;
    expect(r).toMatchObject({ ok: true, conflicts: [], updated: [p.id] });
    expect(env.store.list()).toHaveLength(1);
    expect(env.store.load(p.id)!.name).toBe('Disk name');
  });

  it('a save queued during a scan never overwrites the disk version the scan took', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await editDiskJson(env, 'Smith', (j) => { (j.wall as { width: number }).width = 999; }); // the other Mac
    await tick();
    const done = env.sync.syncAll();
    // The owner edits while the scan runs: persist saves to the browser and queues a folder save.
    p.wall.width = 111;
    env.store.save(p);
    const queued = env.sync.save(p);
    const r = await done;
    await queued;
    expect(r.conflicts).toEqual([p.id]);
    expect((await diskJson(env, 'Smith')).project.wall.width).toBe(999);
    expect(env.store.load(p.id)!.wall.width).toBe(999);
    const copy = env.store.list().find((s) => s.name === 'Smith (conflict copy 2026-12-07)')!;
    expect(env.store.load(copy.id)!.wall.width).toBe(111);
  });

  it('a queued save writes the browser copy as it is when the save runs', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await tick();
    p.wall.width = 150;
    env.store.save(p);
    const queued = env.sync.save(p);
    p.wall.width = 999; // the caller's object changes after the save was queued, not saved to the browser
    await queued;
    expect((await diskJson(env, 'Smith')).project.wall.width).toBe(150);
  });

  it('a folder renamed in Finder keeps its name when the project is saved', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await env.folder.renameDir('Smith', 'Smith 2025');
    await env.sync.syncAll();
    await tick();
    p.wall.width = 200;
    env.store.save(p);
    expect((await env.sync.syncAll()).written).toEqual([p.id]);
    expect(await env.folder.listDirs()).toEqual(['Smith 2025']);
    await tick();
    p.wall.width = 201;
    env.store.save(p);
    await env.sync.save(p);
    expect(await env.folder.listDirs()).toEqual(['Smith 2025']);
    expect((await diskJson(env, 'Smith 2025')).project.wall.width).toBe(201);
    // Renaming the project still renames the folder.
    p.name = 'Jones';
    env.store.save(p);
    await env.sync.save(p);
    expect(await env.folder.listDirs()).toEqual(['Jones']);
  });

  it('sync state round-trips', () => {
    writeSync({ x: { dir: 'D', updatedAt: 'u', jsonHash: 'h', files: {} } });
    expect(readSync().x.dir).toBe('D');
    clearSync();
    expect(readSync()).toEqual({});
  });
});

describe('folder sync follow-ups', () => {
  // A1: one bad project doesn't stop the rest.
  it('a project whose photo cannot be read is skipped; the others still sync', async () => {
    const env = setup();
    const a = await roomProject(env, 'A');
    const b = await roomProject(env, 'B');
    await env.sync.save(a);
    await env.sync.save(b);
    await editDiskJson(env, 'A', (j) => { (j.wall as { width: number }).width = 301; });
    await env.folder.write('A', 'room.jpg', new Blob(['changed in Finder'], { type: 'image/jpeg' }));
    await editDiskJson(env, 'B', (j) => { (j.wall as { width: number }).width = 302; });
    const recA = JSON.stringify(readSync()[a.id]);
    const read = env.folder.read.bind(env.folder);
    env.folder.read = async (dir, file) => {
      if (dir === 'A' && file === 'room.jpg') throw new Error('NotReadableError');
      return read(dir, file);
    };
    const r = await env.sync.syncAll();
    env.folder.read = read;
    expect(r.ok).toBe(true);
    expect(r.updated).toEqual([b.id]);
    expect(r.skipped).toEqual([{ dir: 'A', id: a.id, name: 'A', reason: 'read' }]);
    expect(env.store.load(b.id)!.wall.width).toBe(302);
    expect(env.store.load(a.id)!.wall.width).toBe(a.wall.width);
    expect(JSON.stringify(readSync()[a.id])).toBe(recA);
    expect((await diskJson(env, 'A')).project.wall.width).toBe(301); // left untouched
    expect(r.missing).toEqual([]);
  });

  it('a folder that cannot be listed is skipped, and its project is not marked missing', async () => {
    const env = setup();
    const a = await roomProject(env, 'A');
    const b = await roomProject(env, 'B');
    await env.sync.save(a);
    await env.sync.save(b);
    await editDiskJson(env, 'B', (j) => { (j.wall as { width: number }).width = 302; });
    const listFiles = env.folder.listFiles.bind(env.folder);
    env.folder.listFiles = async (dir) => {
      if (dir === 'A') throw new Error('denied');
      return listFiles(dir);
    };
    const r = await env.sync.syncAll();
    env.folder.listFiles = listFiles;
    expect(r).toMatchObject({ ok: true, updated: [b.id], missing: [], skipped: [{ dir: 'A' }] });
    expect(readSync()[a.id].missing).toBeFalsy();
    expect(env.store.list()).toHaveLength(2);
  });

  it('a project.json that cannot be read is skipped', async () => {
    const env = setup();
    const a = await roomProject(env, 'A');
    await env.sync.save(a);
    const read = env.folder.read.bind(env.folder);
    env.folder.read = async (dir, file) => {
      if (dir === 'A' && file === 'project.json') throw new Error('NotReadableError');
      return read(dir, file);
    };
    const r = await env.sync.syncAll();
    env.folder.read = read;
    expect(r).toMatchObject({ ok: true, missing: [], skipped: [{ dir: 'A' }] });
    expect(readSync()[a.id].missing).toBeFalsy();
  });

  it('a folder project whose photo is missing and not stored is reported as skipped', async () => {
    const env = setup();
    const other = setup();
    const p = await roomProject(other, 'Lost');
    const files = planFiles(p, { [p.room!.photo.key]: 'image/jpeg', [p.room!.mask!]: 'image/png', [p.frames[0].art.imageKey!]: 'image/jpeg' });
    await env.folder.write('Lost', 'project.json', toFolderJson(p, files));
    await env.folder.write('Lost', 'outline.png', new Blob(['mask-bytes'], { type: 'image/png' }));
    // room.jpg and the art file never arrived.
    const r = await env.sync.syncAll();
    expect(r).toMatchObject({ ok: true, imported: [], skipped: [{ dir: 'Lost', id: p.id, name: 'Lost' }] });
    expect(env.store.list()).toHaveLength(0);
    expect(readSync()[p.id]).toBeUndefined();
  });

  it('a project whose writes always fail is skipped; the others are written', async () => {
    const env = setup();
    const a = await roomProject(env, 'A');
    const b = await roomProject(env, 'B');
    const write = env.folder.write.bind(env.folder);
    env.folder.write = async (dir, file, data) => {
      if (dir === 'A') throw new Error('disk full');
      return write(dir, file, data);
    };
    const r = await env.sync.syncAll();
    env.folder.write = write;
    expect(r.ok).toBe(true);
    expect(r.written).toEqual([b.id]);
    expect(r.skipped).toEqual([{ id: a.id, name: 'A', reason: 'write' }]);
    expect(readSync()[a.id]).toBeUndefined();
  });

  // A2: generation guard.
  it('a scan stops without changes once alive() turns false', async () => {
    const env = setup();
    let alive = true;
    const sync = createFolderSync({ folder: env.folder, store: env.store, photos: env.photos, alive: () => alive });
    const a = await roomProject(env, 'A');
    const b = await roomProject(env, 'B');
    await sync.save(a);
    await sync.save(b);
    await editDiskJson(env, 'A', (j) => { (j.wall as { width: number }).width = 301; });
    await tick();
    b.wall.width = 202;
    env.store.save(b);
    await roomProject(env, 'C'); // never synced: would be written
    const recs = JSON.stringify(readSync());
    const stored = JSON.stringify(env.store.list());
    const dirs = (await env.folder.listDirs()).sort();
    const read = env.folder.read.bind(env.folder);
    env.folder.read = async (dir, file) => {
      alive = false; // Change… or Disconnect while the scan reads
      return read(dir, file);
    };
    await expect(sync.syncAll()).rejects.toBeInstanceOf(SyncStopped);
    env.folder.read = read;
    expect(JSON.stringify(readSync())).toBe(recs);
    expect(JSON.stringify(env.store.list())).toBe(stored);
    expect((await env.folder.listDirs()).sort()).toEqual(dirs);
    expect((await diskJson(env, 'B')).project.wall.width).not.toBe(202);
  });

  it('a save that has started writing finishes once alive() turns false, and records nothing', async () => {
    const env = setup();
    let alive = true;
    const sync = createFolderSync({ folder: env.folder, store: env.store, photos: env.photos, alive: () => alive });
    const p = await roomProject(env);
    const write = env.folder.write.bind(env.folder);
    env.folder.write = async (dir, file, data) => {
      await write(dir, file, data);
      alive = false; // Change… or Disconnect after the first file
    };
    await expect(sync.save(p)).rejects.toBeInstanceOf(SyncStopped);
    env.folder.write = write;
    // Every file it names is there: the folder is never left half-written.
    expect(await names(env, 'Smith')).toEqual(['art - Frame 1.jpg', 'outline.png', 'project.json', 'room.jpg']);
    expect(readSync()[p.id]).toBeUndefined();
    // Later jobs of the old engine don't touch the folder at all.
    await expect(sync.putBack(p.id)).rejects.toBeInstanceOf(SyncStopped);
    await expect(sync.remove(p.id)).rejects.toBeInstanceOf(SyncStopped);
    expect(await names(env, 'Smith')).toHaveLength(4);
    writeSync({ [p.id]: { dir: 'Smith', updatedAt: 'u', jsonHash: 'h', files: {} } });
    sync.forget(p.id);
    expect(readSync()[p.id]).toBeTruthy();
  });

  it('a save stopped before its first change writes nothing', async () => {
    const env = setup();
    let alive = true;
    const sync = createFolderSync({ folder: env.folder, store: env.store, photos: env.photos, alive: () => alive });
    const p = await roomProject(env);
    const listDirs = env.folder.listDirs.bind(env.folder);
    env.folder.listDirs = async () => { alive = false; return listDirs(); };
    await expect(sync.save(p)).rejects.toBeInstanceOf(SyncStopped);
    env.folder.listDirs = listDirs;
    expect(await env.folder.listDirs()).toEqual([]);
    expect(readSync()[p.id]).toBeUndefined();
  });

  it('review 1: a stop after the replaced photo is retired still writes the new photo and project.json', async () => {
    const env = setup();
    let alive = true;
    const sync = createFolderSync({ folder: env.folder, store: env.store, photos: env.photos, alive: () => alive });
    const p = await roomProject(env);
    await sync.save(p);
    const rec = readSync()[p.id];
    await tick();
    p.room!.photo.key = await env.photos.put(new Blob(['new-room'], { type: 'image/jpeg' }));
    env.store.save(p);
    const retire = env.folder.retire.bind(env.folder);
    env.folder.retire = async (dir, file) => {
      await retire(dir, file);
      alive = false; // Change… or Disconnect right after the old photo went to Deleted projects
    };
    await expect(sync.save(p)).rejects.toBeInstanceOf(SyncStopped);
    env.folder.retire = retire;
    expect(await names(env, 'Smith')).toEqual(['art - Frame 1.jpg', 'outline.png', 'project.json', 'room.jpg']);
    expect(await text(await env.folder.read('Smith', 'room.jpg'))).toBe('new-room');
    expect((await diskJson(env, 'Smith')).project.updatedAt).toBe(env.store.load(p.id)!.updatedAt);
    expect(readSync()[p.id]).toEqual(rec); // the stale engine records nothing
  });

  it('review 5: a browser project whose id is in an unreadable project.json is not written again', async () => {
    const env = setup();
    const p = await roomProject(env, 'Smith');
    // Its folder exists (from another device or an earlier record), but its project.json is broken.
    await env.folder.write('Smith', 'project.json', JSON.stringify({ project: { id: p.id, name: 'Smith' } }));
    const r = await env.sync.syncAll();
    expect(r.ok).toBe(true);
    expect(r.written).toEqual([]);
    expect(r.skipped).toMatchObject([{ dir: 'Smith', id: p.id, name: 'Smith', reason: 'read' }]);
    expect(await env.folder.listDirs()).toEqual(['Smith']);
  });

  it('review 7: skipped entries say whether reading or writing failed', async () => {
    const env = setup();
    const a = await roomProject(env, 'A');
    await env.folder.write('Broken', 'project.json', '{ not json');
    env.folder.writeFails = (dir) => dir === 'A';
    const r = await env.sync.syncAll();
    env.folder.writeFails = null;
    expect(r.skipped).toContainEqual({ dir: 'Broken', reason: 'read' });
    expect(r.skipped).toContainEqual(expect.objectContaining({ id: a.id, name: 'A', reason: 'write' }));
  });

  // A3: no conflict when the content already matches.
  it('a write whose record was lost is adopted, not a conflict', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    const old = readSync();
    await tick();
    p.wall.width = 200;
    env.store.save(p);
    await env.sync.save(p);
    writeSync(old); // as if setRecord failed (storage full) after the write
    const r = await env.sync.syncAll();
    expect(r).toMatchObject({ ok: true, conflicts: [], conflictCopies: [], updated: [], imported: [] });
    expect(env.store.list()).toHaveLength(1);
    expect(readSync()[p.id].updatedAt).toBe(env.store.load(p.id)!.updatedAt);
    expect(await env.sync.syncAll()).toMatchObject({ ok: true, conflicts: [], updated: [], written: [] });
  });

  it('a disk copy that differs only in updatedAt and selected frame is not a conflict', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await editDiskJson(env, 'Smith', (j) => { j.updatedAt = '2020-01-01T00:00:00.000Z'; j.selectedFrameId = 'other'; });
    await tick();
    env.store.save(p); // restamped, same content
    const r = await env.sync.syncAll();
    expect(r).toMatchObject({ ok: true, conflicts: [], updated: [], written: [] });
    expect(env.store.list()).toHaveLength(1);
    expect(await env.sync.syncAll()).toMatchObject({ ok: true, conflicts: [], updated: [], written: [] });
  });

  it('after sync state is cleared, a restamped but identical copy is matched, not a conflict', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    clearSync();
    await tick();
    env.store.save(p);
    const r = await env.sync.syncAll();
    expect(r).toMatchObject({ ok: true, conflicts: [] });
    expect(env.store.list()).toHaveLength(1);
    expect(readSync()[p.id].dir).toBe('Smith');
  });

  it('a different photo on disk is still a conflict', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await env.folder.write('Smith', 'room.jpg', new Blob(['another photo'], { type: 'image/jpeg' }));
    await tick();
    env.store.save(p);
    expect((await env.sync.syncAll()).conflicts).toEqual([p.id]);
  });

  // A4: which copy was made.
  it('reports the conflict copy it made', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await editDiskJson(env, 'Smith', (j) => { j.name = 'Disk name'; });
    await tick();
    p.wall.width = 200;
    env.store.save(p);
    const r = await env.sync.syncAll();
    const copy = env.store.list().find((s) => s.id !== p.id)!;
    expect(r.conflicts).toEqual([p.id]);
    expect(r.conflictCopies).toEqual([{ of: p.id, copy: copy.id }]);
  });

  // A5: a failed first write leaves no empty folder.
  it('a failed first write removes the empty folder it made', async () => {
    const env = setup();
    const p = await roomProject(env);
    env.folder.writeFails = () => true;
    await expect(env.sync.save(p)).rejects.toThrow();
    env.folder.writeFails = null;
    expect(await env.folder.listDirs()).toEqual([]);
    await env.sync.save(p);
    expect(await env.folder.listDirs()).toEqual(['Smith']); // the name isn't skipped
  });

  it('a failed later write keeps the folder with what was written', async () => {
    const env = setup();
    const p = await roomProject(env);
    env.folder.writeFails = (_dir, file) => file === 'project.json';
    await expect(env.sync.save(p)).rejects.toThrow();
    env.folder.writeFails = null;
    expect(await env.folder.listDirs()).toEqual(['Smith']);
    expect((await names(env, 'Smith')).length).toBeGreaterThan(0);
  });

  it('a failed write into an existing folder never removes it', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await tick();
    p.wall.width = 200;
    env.store.save(p);
    env.folder.writeFails = () => true;
    await expect(env.sync.save(p)).rejects.toThrow();
    env.folder.writeFails = null;
    expect(await names(env, 'Smith')).toContain('project.json');
  });

  // A6: test gaps.
  it('a both-changed project deleted from the browser mid-scan imports the disk version', async () => {
    const env = setup();
    const p = await roomProject(env);
    await env.sync.save(p);
    await editDiskJson(env, 'Smith', (j) => { j.name = 'Disk name'; });
    await env.folder.write('Smith', 'room.jpg', new Blob(['a different room photo'], { type: 'image/jpeg' }));
    await tick();
    p.wall.width = 200;
    env.store.save(p);
    // Deleted after the scan planned a conflict, while it stores the disk photos.
    const put = env.photos.put.bind(env.photos);
    let edit: (() => void) | null = () => env.store.remove(p.id);
    env.photos.put = async (b) => {
      const key = await put(b);
      if (edit) { edit(); edit = null; }
      return key;
    };
    const r = await env.sync.syncAll();
    env.photos.put = put;
    expect(r).toMatchObject({ ok: true, conflicts: [], conflictCopies: [], updated: [p.id] });
    expect(env.store.list()).toHaveLength(1);
    expect(env.store.load(p.id)!.name).toBe('Disk name');
    expect(await text(await env.photos.get(env.store.load(p.id)!.room!.photo.key))).toBe('a different room photo');
    expect(readSync()[p.id].updatedAt).toBe(env.store.load(p.id)!.updatedAt);
  });

  it('a browser copy that appears mid-scan during an import is kept as a conflict copy', async () => {
    const env = setup();
    const other = setup();
    const p = await roomProject(other, 'From Finder');
    const files = planFiles(p, { [p.room!.photo.key]: 'image/jpeg', [p.room!.mask!]: 'image/png', [p.frames[0].art.imageKey!]: 'image/jpeg' });
    await env.folder.write('From Finder', 'project.json', toFolderJson(p, files));
    await env.folder.write('From Finder', 'room.jpg', new Blob(['room-bytes'], { type: 'image/jpeg' }));
    await env.folder.write('From Finder', 'outline.png', new Blob(['mask-bytes'], { type: 'image/png' }));
    await env.folder.write('From Finder', 'art - Frame 1.jpg', new Blob(['art-bytes'], { type: 'image/jpeg' }));
    const put = env.photos.put.bind(env.photos);
    let edit: (() => void) | null = () => {
      const mine = structuredClone(p);
      mine.wall.width = 444;
      env.store.save(mine); // e.g. another tab saved the same project
    };
    env.photos.put = async (b) => {
      const key = await put(b);
      if (edit) { edit(); edit = null; }
      return key;
    };
    const r = await env.sync.syncAll();
    env.photos.put = put;
    expect(r.ok).toBe(true);
    expect(r.conflicts).toEqual([p.id]);
    const copy = env.store.list().find((s) => s.id !== p.id)!;
    expect(r.conflictCopies).toEqual([{ of: p.id, copy: copy.id }]);
    expect(env.store.load(copy.id)!.wall.width).toBe(444);
    expect(env.store.load(p.id)!.wall.width).toBe(p.wall.width);
  });
});
