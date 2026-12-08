import { describe, it, expect, vi, afterEach } from 'vitest';
import { migrateStoredProjects, embeddedPhotos, importProjectWithPhotos, isUsableProject, referencedPhotoKeys, openProjectsDialog } from '../src/ui/projectList';
import type { FolderControl, FolderState } from '../src/ui/folderControl';
import { defaultProject } from '../src/model/defaults';
import { createStore, exportProject, importProject } from '../src/model/store';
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
    p.room = { photo: { key: 'old-key', width: 4, height: 3 }, wallHeight: 92.5, leftWidth: 144, rightWidth: 94, focal35: 26, lines: {}, mask: null };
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

  it('stores the embedded mask and remaps the room to its new key', async () => {
    const photos = memoryPhotos();
    const p = roomProject();
    p.room!.mask = 'm1';
    const json = exportProject(p, { 'old-key': 'data:image/jpeg;base64,AQID', m1: 'data:image/png;base64,BAUG' });
    const { project, notice } = await importProjectWithPhotos(json, photos);
    expect(notice).toBeNull();
    const key = project.room!.mask!;
    expect(key).not.toBe(project.room!.photo.key);
    expect(await bytesOf(photos.blobs.get(key)!)).toEqual([4, 5, 6]);
  });

  it('loads with mask null when the file lacks the mask image', async () => {
    const photos = memoryPhotos();
    const p = roomProject();
    p.room!.mask = 'm1';
    const { project, notice } = await importProjectWithPhotos(exportProject(p, { 'old-key': 'data:image/jpeg;base64,AQID' }), photos);
    expect(notice).toBeNull();
    expect(project.room!.mask).toBeNull();
    expect(project.room!.photo.key).toBe('new-1');
    expect(photos.blobs.size).toBe(1);
  });

  it('embeds art keys and re-keys them on import', async () => {
    const photos = memoryPhotos();
    const key = await photos.put(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
    const p = defaultProject('wall');
    p.frames[0].art.imageKey = key;
    const json = exportProject(p, await embeddedPhotos(p, photos));
    const { project } = await importProjectWithPhotos(json, photos);
    const k2 = project.frames[0].art.imageKey!;
    expect(k2).not.toBe(key);
    expect(await bytesOf((await photos.get(k2))!)).toEqual([1, 2, 3]);
  });

  it('clears artwork whose image is not in the file', async () => {
    const p = defaultProject('wall');
    p.frames[0].art.imageKey = 'gone';
    const { project } = await importProjectWithPhotos(exportProject(p), memoryPhotos());
    expect(project.frames[0].art.imageKey).toBeNull();
  });

  it('moves a v1 file\'s data-URL artwork into the store', async () => {
    const p = defaultProject('wall') as unknown as { schemaVersion: number; frames: { art: Record<string, unknown> }[] };
    p.schemaVersion = 1;
    delete p.frames[0].art.imageKey;
    p.frames[0].art.imageDataUrl = 'data:image/png;base64,AQID';
    const photos = memoryPhotos();
    const { project } = await importProjectWithPhotos(JSON.stringify({ project: p }), photos);
    expect(project.schemaVersion).toBe(2);
    expect(await bytesOf((await photos.get(project.frames[0].art.imageKey!))!)).toEqual([1, 2, 3]);
  });

  it('referencedPhotoKeys includes art keys', () => {
    const p = defaultProject('wall');
    p.frames[0].art.imageKey = 'a1';
    const store = { list: () => [{ id: p.id }], load: () => p } as unknown as Parameters<typeof referencedPhotoKeys>[0];
    expect([...referencedPhotoKeys(store)]).toEqual(['a1']);
  });
});

describe('embeddedPhotos with a mask', () => {
  const blobStore = (keys: string[]) => ({ async get(k: string) { return keys.includes(k) ? new Blob([new Uint8Array([1])], { type: 'image/png' }) : null; } }) as unknown as PhotoStore;
  const maskedProject = () => {
    const p = defaultProject('room');
    p.room = { photo: { key: 'ph', width: 4, height: 3 }, wallHeight: 92.5, leftWidth: 144, rightWidth: 94, focal35: 26, lines: {}, mask: 'mk' };
    return p;
  };
  it('returns both data URLs when both blobs exist', async () => {
    expect(Object.keys(await embeddedPhotos(maskedProject(), blobStore(['ph', 'mk']))).sort()).toEqual(['mk', 'ph']);
  });
  it('returns only the photo when the mask blob is missing', async () => {
    expect(Object.keys(await embeddedPhotos(maskedProject(), blobStore(['ph'])))).toEqual(['ph']);
  });
});

describe('referencedPhotoKeys', () => {
  it('includes the photo key and the mask key', () => {
    const p = defaultProject('room');
    p.room = { photo: { key: 'ph', width: 4, height: 3 }, wallHeight: 92.5, leftWidth: 144, rightWidth: 94, focal35: 26, lines: {}, mask: 'mk' };
    const store = { list: () => [{ id: p.id }], load: () => p } as unknown as Parameters<typeof referencedPhotoKeys>[0];
    expect([...referencedPhotoKeys(store)].sort()).toEqual(['mk', 'ph']);
  });
});

describe('migrateStoredProjects', () => {
  it('does not save a stripped project when the photo store write fails', async () => {
    const p = defaultProject('wall') as unknown as { schemaVersion: number; id: string; frames: { art: Record<string, unknown> }[] };
    p.schemaVersion = 1;
    p.frames[0].art.imageDataUrl = 'data:image/png;base64,AQID';
    const save = vi.fn();
    const store = { list: () => [{ id: p.id }], load: () => p, save } as unknown as Parameters<typeof migrateStoredProjects>[0];
    const failing = { put: async () => { throw new Error('quota'); } } as unknown as PhotoStore;
    await migrateStoredProjects(store, failing);
    expect(save).not.toHaveBeenCalled();
    expect(p.frames[0].art.imageDataUrl).toBe('data:image/png;base64,AQID');
  });
});

describe('openProjectsDialog Delete', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
    localStorage.clear();
  });

  /** Opens the dialog with a folder in `state` (none: no folder control) and clicks Delete on “Smith”; returns the confirm text. */
  function deleteText(state: FolderState | null): string {
    if (!HTMLDialogElement.prototype.showModal) HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) { this.open = true; });
    const store = createStore(localStorage);
    const open = defaultProject('wall');
    open.name = 'Open one';
    store.save(open);
    const smith = defaultProject('wall');
    smith.name = 'Smith';
    store.save(smith);
    const folder = state === null ? undefined : ({
      state: () => state, missing: () => false, folderName: () => 'Frame Designer',
      refresh: () => new Promise(() => undefined), removed: vi.fn(), saved: vi.fn(),
    } as unknown as FolderControl);
    const photos: PhotoStore = { put: async () => 'k', get: async () => null, remove: async () => undefined, keys: async () => [] };
    openProjectsDialog({ store, current: () => open, open: vi.fn(), create: vi.fn(), flush: vi.fn(), currentDeleted: vi.fn(), photos, folder });
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const item = [...document.querySelectorAll('.project-item')].find((li) => li.querySelector('.project-name')?.textContent === 'Smith')!;
    [...item.querySelectorAll('button')].find((b) => b.textContent === 'Delete')!.click();
    return ask.mock.calls[0][0] as string;
  }

  it('with a folder connected, says the folder moves to Deleted projects', () => {
    for (const state of ['saved', 'saving', 'error', 'disconnected'] as const) {
      document.body.replaceChildren();
      localStorage.clear();
      vi.restoreAllMocks();
      const t = deleteText(state);
      expect(t).toBe('Delete “Smith”? Its folder moves to Deleted projects.');
      expect(t).not.toContain("can't be undone");
    }
  });

  it('without a folder, still warns it can\'t be undone', () => {
    expect(deleteText(null)).toBe("Delete “Smith”? This can't be undone.");
    document.body.replaceChildren();
    vi.restoreAllMocks();
    expect(deleteText('none')).toBe("Delete “Smith”? This can't be undone.");
    document.body.replaceChildren();
    vi.restoreAllMocks();
    expect(deleteText('unsupported')).toBe("Delete “Smith”? This can't be undone.");
  });
});
