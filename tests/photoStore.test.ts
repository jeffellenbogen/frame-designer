import { describe, it, expect } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { claimPhotos, createPhotoStore, holdPhotos, prunePhotos } from '../src/model/photoStore';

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
    claimPhotos(a, b); // both were saved into projects; only a still is
    expect(await prunePhotos(s, () => new Set([a]))).toBe(1);
    expect(await s.keys()).toEqual([a]);
    expect(await s.get(b)).toBeNull();
  });
  it('prunePhotos keeps a photo the undo history holds', async () => {
    const s = createPhotoStore(new IDBFactory());
    const a = await s.put(blobOf([1]));
    claimPhotos(a); // saved, then replaced: no project uses it, but undo could bring it back
    holdPhotos([a]);
    expect(await prunePhotos(s, () => new Set())).toBe(0);
    holdPhotos([]);
    expect(await prunePhotos(s, () => new Set())).toBe(1);
  });

  it('prunePhotos keeps a photo put this session that no project has claimed yet', async () => {
    const s = createPhotoStore(new IDBFactory());
    const a = await s.put(blobOf([1]));
    expect(await prunePhotos(s, () => new Set())).toBe(0);
    expect(await s.keys()).toEqual([a]);
  });

  it('a photo put while a prune runs survives it', async () => {
    const s = createPhotoStore(new IDBFactory());
    const old = await s.put(blobOf([1]));
    claimPhotos(old);
    let late: Promise<string> | null = null;
    const pruning = prunePhotos(s, () => {
      late ??= s.put(blobOf([2])); // e.g. a photo picked while the prune lists keys
      return new Set();
    });
    expect(await pruning).toBe(1);
    const key = await late!;
    expect(await s.keys()).toEqual([key]);
  });

  it('a photo saved into a project after the reference scan survives the prune', async () => {
    const s = createPhotoStore(new IDBFactory());
    const keys = [await s.put(blobOf([1])), await s.put(blobOf([2])), await s.put(blobOf([3]))];
    claimPhotos(...keys); // e.g. a mask claimed by an earlier save, then attached again elsewhere
    const used = new Set<string>();
    let scans = 0;
    const n = await prunePhotos(s, () => {
      if (++scans === 2) used.add(keys[2]); // saved after the first scan, before its deletion
      return new Set(used);
    });
    expect(n).toBe(2);
    expect(await s.keys()).toEqual([keys[2]]);
  });
});
