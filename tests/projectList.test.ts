import { describe, it, expect } from 'vitest';
import { embeddedPhotos, importProjectWithPhotos, isUsableProject } from '../src/ui/projectList';
import { defaultProject } from '../src/model/defaults';
import { exportProject, importProject } from '../src/model/store';
import type { PhotoStore } from '../src/model/photoStore';
import type { Project } from '../src/model/types';

describe('isUsableProject', () => {
  it('accepts a default project', () => {
    expect(isUsableProject(defaultProject('wall'))).toBe(true);
  });

  it('rejects an import whose frames are empty objects', () => {
    const json = JSON.stringify({ ...defaultProject('wall'), frames: [{}] });
    expect(isUsableProject(importProject(json))).toBe(false);
  });

  it('rejects a wall without a finite size', () => {
    const p = defaultProject('wall');
    expect(isUsableProject({ ...p, wall: { color: '#fff' } } as unknown as Project)).toBe(false);
  });
});

describe('importProjectWithPhotos', () => {
  function memoryPhotos(): PhotoStore & { blobs: Map<string, Blob> } {
    const blobs = new Map<string, Blob>();
    let n = 0;
    return {
      blobs,
      async put(blob) { const k = `new-${++n}`; blobs.set(k, blob); return k; },
      async get(k) { return blobs.get(k) ?? null; },
      async remove(k) { blobs.delete(k); },
      async keys() { return [...blobs.keys()]; },
    };
  }
  function roomProject(): Project {
    const p = defaultProject('room');
    p.room = { photo: { key: 'old-key', width: 4, height: 3 }, wallHeight: 92.5, leftWidth: 144, rightWidth: 94, focal35: 26, lines: {} };
    return p;
  }
  const bytesOf = (b: Blob) => new Promise<number[]>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(Array.from(new Uint8Array(r.result as ArrayBuffer)));
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(b);
  });

  it('stores the embedded photo and remaps the room to its new key', async () => {
    const photos = memoryPhotos();
    const json = exportProject(roomProject(), { 'old-key': 'data:image/jpeg;base64,AQID+g==' });
    const { project, notice } = await importProjectWithPhotos(json, photos);
    expect(notice).toBeNull();
    expect(project.room?.photo.key).toBe('new-1');
    const stored = photos.blobs.get('new-1')!;
    expect(stored.type).toBe('image/jpeg');
    expect(await bytesOf(stored)).toEqual([1, 2, 3, 250]);
  });

  it('drops the room with a notice when the file lacks its photo', async () => {
    const photos = memoryPhotos();
    const { project, notice } = await importProjectWithPhotos(exportProject(roomProject()), photos);
    expect(project.room).toBeNull();
    expect(notice).toBe("Imported — the room photo wasn't in the file; choose it again.");
    expect(photos.blobs.size).toBe(0);
  });

  it('round trips through the export helper', async () => {
    const photos = memoryPhotos();
    const key = await photos.put(new Blob([new Uint8Array([9, 8, 7])], { type: 'image/jpeg' }));
    const p = roomProject();
    p.room!.photo.key = key;
    const json = exportProject(p, await embeddedPhotos(p, photos));
    const { project, notice } = await importProjectWithPhotos(json, photos);
    expect(notice).toBeNull();
    expect(project.room!.photo.key).not.toBe(key);
    expect(await bytesOf((await photos.get(project.room!.photo.key))!)).toEqual([9, 8, 7]);
  });
});
