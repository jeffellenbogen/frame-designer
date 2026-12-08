import { describe, it, expect } from 'vitest';
import { directoryFolder, memoryFolder } from '../../src/folder/projectFolder';
import { DELETED_DIR } from '../../src/folder/format';

const text = (b: Blob | null): Promise<string | null> =>
  b === null
    ? Promise.resolve(null)
    : new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(r.result as string);
        r.onerror = () => rej(r.error);
        r.readAsText(b);
      });

describe('memoryFolder', () => {
  it('write then read returns the same bytes', async () => {
    const f = memoryFolder();
    await f.write('A', 'a.txt', 'hello');
    expect(await text(await f.read('A', 'a.txt'))).toBe('hello');
    await f.write('A', 'b.bin', new Blob(['xyz']));
    expect(await text(await f.read('A', 'b.bin'))).toBe('xyz');
    expect((await f.listFiles('A')).map((i) => i.name).sort()).toEqual(['a.txt', 'b.bin']);
    expect((await f.listFiles('A'))[0].size).toBeGreaterThan(0);
  });

  it('missing dir or file reads as null / empty', async () => {
    const f = memoryFolder();
    expect(await f.read('Nope', 'x')).toBeNull();
    expect(await f.listFiles('Nope')).toEqual([]);
    await f.write('A', 'a', '1');
    expect(await f.read('A', 'x')).toBeNull();
  });

  it('listDirs excludes Deleted projects', async () => {
    const f = memoryFolder();
    await f.write('A', 'a', '1');
    await f.write('A', 'b', '1');
    await f.retire('A', 'b');
    expect(await f.listDirs()).toEqual(['A']);
  });

  it('retire moves a file into Deleted projects and never deletes', async () => {
    const f = memoryFolder();
    await f.write('A', 'room.jpg', 'one');
    await f.retire('A', 'room.jpg');
    expect(await f.read('A', 'room.jpg')).toBeNull();
    expect(await text(await f.peekDeleted('A room.jpg'))).toBe('one');
    await f.write('A', 'room.jpg', 'two');
    await f.retire('A', 'room.jpg');
    const names = f.deletedNames();
    expect(names).toHaveLength(2);
  });

  it('retire a whole folder', async () => {
    const f = memoryFolder();
    await f.write('A', 'a', 'first');
    await f.retire('A');
    expect(await f.listDirs()).toEqual([]);
  });

  it('retire keeps both folders of the same name', async () => {
    const f = memoryFolder();
    await f.write('A', 'a', 'first');
    await f.retire('A');
    await f.write('A', 'a', 'second');
    await f.retire('A');
    expect(await text(await f.peekDeleted('A/a'))).toBe('first');
    expect(await text(await f.peekDeleted('A (2)/a'))).toBe('second');
  });

  it('renameDir moves every file', async () => {
    const f = memoryFolder();
    await f.write('A', 'a', '1');
    await f.write('A', 'b', '2');
    await f.renameDir('A', 'B');
    expect(await f.listDirs()).toEqual(['B']);
    expect(await text(await f.read('B', 'b'))).toBe('2');
    expect(await f.read('A', 'a')).toBeNull();
  });

  it('failing makes every call reject', async () => {
    const f = memoryFolder();
    f.failing = true;
    await expect(f.listDirs()).rejects.toThrow();
    await expect(f.listFiles('A')).rejects.toThrow();
    await expect(f.read('A', 'a')).rejects.toThrow();
    await expect(f.write('A', 'a', '1')).rejects.toThrow();
    await expect(f.retire('A')).rejects.toThrow();
    await expect(f.renameDir('A', 'B')).rejects.toThrow();
  });

  it('renameDir onto an existing dir rejects and leaves both untouched', async () => {
    const f = memoryFolder();
    await f.write('Kitchen', 'room.jpg', 'mine');
    await f.write('Kitchen draft', 'room.jpg', 'draft');
    await expect(f.renameDir('Kitchen draft', 'Kitchen')).rejects.toThrow();
    expect(await text(await f.read('Kitchen', 'room.jpg'))).toBe('mine');
    expect(await text(await f.read('Kitchen draft', 'room.jpg'))).toBe('draft');
  });

  it('refuses Deleted projects as a dir argument (case-insensitive)', async () => {
    const f = memoryFolder();
    await f.write('A', 'a', '1');
    for (const d of [DELETED_DIR, DELETED_DIR.toLowerCase()]) {
      await expect(f.write(d, 'x', '1')).rejects.toThrow();
      await expect(f.read(d, 'x')).rejects.toThrow();
      await expect(f.listFiles(d)).rejects.toThrow();
      await expect(f.retire(d)).rejects.toThrow();
      await expect(f.retire(d, 'x')).rejects.toThrow();
      await expect(f.renameDir('A', d)).rejects.toThrow();
      await expect(f.renameDir(d, 'B')).rejects.toThrow();
    }
    expect(await f.listDirs()).toEqual(['A']);
  });
});

describe('directoryFolder', () => {
  it('treats a NotFoundError from another realm (not a DOMException here) as missing', async () => {
    const notFound = Object.assign(new Error('not found'), { name: 'NotFoundError' });
    const handle = {
      name: 'Frame Designer',
      getDirectoryHandle: async () => { throw notFound; },
    } as unknown as FileSystemDirectoryHandle;
    const folder = directoryFolder(handle);
    expect(await folder.listFiles('Nope')).toEqual([]);
    expect(await folder.read('Nope', 'project.json')).toBeNull();
  });

  it('still throws other errors', async () => {
    const handle = {
      name: 'Frame Designer',
      getDirectoryHandle: async () => { throw Object.assign(new Error('denied'), { name: 'NotAllowedError' }); },
    } as unknown as FileSystemDirectoryHandle;
    await expect(directoryFolder(handle).listFiles('Nope')).rejects.toThrow('denied');
  });
});
