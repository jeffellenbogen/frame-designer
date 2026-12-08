import { describe, it, expect, vi } from 'vitest';
import { migrateArtImages, projectPhotoKeys } from '../src/model/projectPhotos';
import { defaultFrame, defaultProject } from '../src/model/defaults';
import type { PhotoStore } from '../src/model/photoStore';
import type { Project } from '../src/model/types';

function memoryPhotos() {
  const blobs = new Map<string, Blob>();
  const put = vi.fn(async (b: Blob) => { const k = `k${blobs.size + 1}`; blobs.set(k, b); return k; });
  return { blobs, put, store: { put, get: async (k: string) => blobs.get(k) ?? null } as unknown as PhotoStore };
}

describe('projectPhotoKeys', () => {
  it('lists room, outline and art keys once', () => {
    const p = defaultProject('room');
    p.room = { photo: { key: 'r', width: 4, height: 3 }, wallHeight: 92.5, leftWidth: 144, rightWidth: 94, focal35: 26, lines: {}, mask: 'm' };
    p.frames = [defaultFrame(), defaultFrame(), defaultFrame()];
    p.frames[0].art.imageKey = 'a';
    p.frames[1].art.imageKey = 'a';
    expect(projectPhotoKeys(p).sort()).toEqual(['a', 'm', 'r']);
  });
});

describe('migrateArtImages', () => {
  it('moves data URLs into the store', async () => {
    const m = memoryPhotos();
    const p = defaultProject('wall') as unknown as { schemaVersion: number; frames: { art: Record<string, unknown> }[] };
    p.schemaVersion = 1;
    p.frames[0].art.imageDataUrl = 'data:image/png;base64,iVBORw0KGgo=';
    expect(await migrateArtImages(p as unknown as Project, m.store)).toBe(true);
    const art = p.frames[0].art;
    expect(m.blobs.get(art.imageKey as string)!.type).toBe('image/png');
    expect('imageDataUrl' in art).toBe(false);
    expect(p.schemaVersion).toBe(2);
  });

  it('leaves a v2 project alone', async () => {
    const m = memoryPhotos();
    expect(await migrateArtImages(defaultProject('wall'), m.store)).toBe(false);
    expect(m.put).not.toHaveBeenCalled();
  });

  it('leaves the project unchanged when the store write fails', async () => {
    const p = defaultProject('wall') as unknown as { schemaVersion: number; frames: { art: Record<string, unknown> }[] };
    p.schemaVersion = 1;
    p.frames[0].art.imageDataUrl = 'data:image/png;base64,AQID';
    const failing = { put: async () => { throw new Error('quota'); } } as unknown as PhotoStore;
    await expect(migrateArtImages(p as unknown as Project, failing)).rejects.toThrow('quota');
    expect(p.frames[0].art.imageDataUrl).toBe('data:image/png;base64,AQID');
    expect(p.schemaVersion).toBe(1);
  });
});
