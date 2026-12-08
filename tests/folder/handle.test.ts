import { describe, it, expect } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { savedHandle, saveHandle, folderSupported } from '../../src/folder/handle';

describe('saved folder handle', () => {
  it('is null until saved, then round-trips and clears', async () => {
    const f = new IDBFactory();
    expect(await savedHandle(f)).toBeNull();
    const h = { kind: 'directory', name: 'Frame Designer' } as unknown as FileSystemDirectoryHandle;
    await saveHandle(h, f);
    expect((await savedHandle(f))?.name).toBe('Frame Designer');
    await saveHandle(null, f);
    expect(await savedHandle(f)).toBeNull();
  });
  it('reports unsupported in jsdom', () => expect(folderSupported()).toBe(false));
});
