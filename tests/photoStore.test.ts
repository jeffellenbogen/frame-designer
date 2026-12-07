import { describe, it, expect } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createPhotoStore, prunePhotos } from '../src/model/photoStore';

const blobOf = (bytes: number[], type = 'image/jpeg') => new Blob([new Uint8Array(bytes)], { type });
async function bytesOf(b: Blob): Promise<number[]> {
  return Array.from(new Uint8Array(await new Promise<ArrayBuffer>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as ArrayBuffer);
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(b);
  })));
}

describe('photoStore', () => {
  it('round trips bytes and type', async () => {
    const s = createPhotoStore(new IDBFactory());
    const key = await s.put(blobOf([1, 2, 3, 250]));
    const got = (await s.get(key))!;
    expect(got.type).toBe('image/jpeg');
    expect(await bytesOf(got)).toEqual([1, 2, 3, 250]);
  });
  it('returns null for a missing key', async () => {
    expect(await createPhotoStore(new IDBFactory()).get('nope')).toBeNull();
  });
  it('removes', async () => {
    const s = createPhotoStore(new IDBFactory());
    const key = await s.put(blobOf([1]));
    await s.remove(key);
    expect(await s.get(key)).toBeNull();
  });
  it('lists keys', async () => {
    const s = createPhotoStore(new IDBFactory());
    const a = await s.put(blobOf([1]));
    const b = await s.put(blobOf([2]));
    expect((await s.keys()).sort()).toEqual([a, b].sort());
  });
  it('prunePhotos keeps shared photos', async () => {
    const s = createPhotoStore(new IDBFactory());
    const a = await s.put(blobOf([1]));
    const b = await s.put(blobOf([2]));
    expect(await prunePhotos(s, new Set([a]))).toBe(1);
    expect(await s.keys()).toEqual([a]);
    expect(await s.get(b)).toBeNull();
  });
});
