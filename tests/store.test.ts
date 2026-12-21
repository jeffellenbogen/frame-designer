import { describe, it, expect } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createPhotoStore, prunePhotos } from '../src/model/photoStore';
import { createStore, exportProject, importProject, readProjectFile } from '../src/model/store';
import { defaultAllowances, defaultProject } from '../src/model/defaults';
import { computeFrame } from '../src/calc/frameGeometry';
import { computeCutList } from '../src/calc/cutList';
import { planLumber } from '../src/calc/lumber';
import { renderShopSheet } from '../src/ui/shopSheet';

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

describe('store', () => {
  it('round trips save, list, load', () => {
    const s = createStore(memStorage());
    const p = defaultProject('wall');
    expect(s.save(p)).toEqual({ ok: true });
    const list = s.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: p.id, name: p.name, mode: 'wall' });
    const loaded = s.load(p.id)!;
    expect(loaded.id).toBe(p.id);
    expect(loaded.updatedAt).toBe(list[0].updatedAt);
  });

  it('B8: save with keepStamp writes the project but keeps its stamp and list position', async () => {
    const s = createStore(memStorage());
    const a = defaultProject('wall'); a.name = 'A';
    const b = defaultProject('wall'); b.name = 'B';
    s.save(a);
    await new Promise((r) => setTimeout(r, 5));
    s.save(b);
    const stamp = s.load(a.id)!.updatedAt;
    const loaded = s.load(a.id)!;
    loaded.selectedFrameId = null;
    await new Promise((r) => setTimeout(r, 5));
    expect(s.save(loaded, { keepStamp: true })).toEqual({ ok: true });
    expect(loaded.updatedAt).toBe(stamp);
    expect(s.load(a.id)!.selectedFrameId).toBeNull();
    expect(s.load(a.id)!.updatedAt).toBe(stamp);
    expect(s.list().map((x) => [x.name, x.updatedAt])).toEqual([['B', s.load(b.id)!.updatedAt], ['A', stamp]]);
  });

  it('lists newest first', () => {
    const s = createStore(memStorage());
    const a = defaultProject('wall'); a.name = 'A';
    const b = defaultProject('wall'); b.name = 'B';
    s.save(a);
    s.save(b);
    expect(s.list().map((x) => x.name)).toEqual(['B', 'A']);
    s.save(a);
    expect(s.list().map((x) => x.name)).toEqual(['A', 'B']);
  });

  it('duplicates with new id and (copy) name', () => {
    const s = createStore(memStorage());
    const p = defaultProject('frame'); p.name = 'Mine';
    s.save(p);
    const d = s.duplicate(p.id);
    expect(d.id).not.toBe(p.id);
    expect(d.name).toBe('Mine (copy)');
    expect(s.load(d.id)).not.toBeNull();
    expect(s.list()).toHaveLength(2);
  });

  it('remove clears both keys', () => {
    const st = memStorage();
    const s = createStore(st);
    const p = defaultProject('wall');
    s.save(p);
    s.remove(p.id);
    expect(st.getItem('fd:project:' + p.id)).toBeNull();
    expect(JSON.parse(st.getItem('fd:index')!)).toEqual([]);
    expect(s.load(p.id)).toBeNull();
  });

  it('reports quota failure and keeps the previous version', () => {
    const st = memStorage();
    const s = createStore(st);
    const p = defaultProject('wall'); p.name = 'old';
    s.save(p);
    st.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
    p.name = 'new';
    expect(s.save(p)).toEqual({ ok: false, reason: 'quota' });
    expect(s.load(p.id)!.name).toBe('old');
  });

  it('reports unknown failures', () => {
    const st = memStorage();
    const s = createStore(st);
    st.setItem = () => { throw new Error('boom'); };
    expect(s.save(defaultProject('wall'))).toEqual({ ok: false, reason: 'unknown' });
  });

  it('rejects bad JSON', () => {
    expect(() => importProject('not json')).toThrow(/not a valid project file/i);
  });

  it('rejects wrong shape', () => {
    expect(() => importProject('{"schemaVersion":99}')).toThrow(/unsupported|not a valid/i);
    expect(() => importProject('null')).toThrow(/not a valid/i);
  });

  it('readProjectFile accepts schemaVersion 1 and 2 and still rejects 3', () => {
    const p = defaultProject('wall');
    for (const v of [1, 2]) {
      expect(readProjectFile(JSON.stringify({ project: { ...p, schemaVersion: v } })).project.frames).toHaveLength(p.frames.length);
    }
    expect(() => readProjectFile(JSON.stringify({ project: { ...p, schemaVersion: 3 } }))).toThrow(/unsupported/i);
  });

  it('fills missing shop fields with defaults and drops malformed boards', () => {
    const p = defaultProject('wall') as unknown as Record<string, unknown>;
    delete p.boards; delete p.allowances; delete p.sticks; delete p.orientation;
    const q = importProject(JSON.stringify({ project: p }));
    expect(q.boards).toEqual([]);
    expect(q.allowances).toEqual(defaultAllowances());
    expect(q.sticks).toBe(1);
    expect(q.orientation).toBe('auto');
    const frame = q.frames[0];
    const dims = computeFrame(frame);
    const cut = computeCutList(frame, dims, q.allowances, q.sticks);
    const lumber = planLumber(cut, q.boards, q.allowances, q.orientation, q.sticks);
    expect(() => renderShopSheet(q, frame, dims, cut, lumber)).not.toThrow();

    const good = { id: 'b1', label: 'Oak', nominal: '4/4', roughThickness: 1, width: 6, length: 96, count: 1 };
    const r = importProject(JSON.stringify({
      ...p,
      boards: [good, null, 'x', { ...good, id: 'b2', width: 'wide' }, { ...good, id: 'b3', length: undefined }],
      allowances: { ...defaultAllowances(), sawKerf: 'thin' },
      sticks: 3,
      orientation: 'diagonal',
    }));
    expect(r.boards).toEqual([good]);
    expect(r.allowances).toEqual(defaultAllowances());
    expect(r.sticks).toBe(1);
    expect(r.orientation).toBe('auto');
  });

  it('import round trips except id', () => {
    const p = defaultProject('frame');
    const text = exportProject(p);
    expect(JSON.parse(text)).toMatchObject({ app: 'frame-designer' });
    const q = importProject(text);
    expect(q.id).not.toBe(p.id);
    const { id: _a, ...rest } = p;
    const { id: _b, ...restQ } = q;
    expect(restQ).toEqual(rest);
  });
});

describe('duplicate failure', () => {
  it('throws when storage is full and leaves original intact', () => {
    const st = memStorage();
    const s = createStore(st);
    const p = defaultProject('wall');
    s.save(p);
    st.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
    expect(() => s.duplicate(p.id)).toThrow(/storage is full/);
    expect(s.load(p.id)).not.toBeNull();
    expect(s.list()).toHaveLength(1);
  });
});

describe('photos in project files', () => {
  it('exports photos only when given', () => {
    const p = defaultProject('wall');
    expect(JSON.parse(exportProject(p, { k: 'data:image/jpeg;base64,AAAA' })).photos.k).toBe('data:image/jpeg;base64,AAAA');
    expect('photos' in JSON.parse(exportProject(p))).toBe(false);
    expect('photos' in JSON.parse(exportProject(p, {}))).toBe(false);
  });
  it('readProjectFile round trips project and photos', () => {
    const p = defaultProject('wall');
    const r = readProjectFile(exportProject(p, { k: 'data:image/png;base64,QQ==' }));
    expect(r.project.name).toBe(p.name);
    expect(r.photos).toEqual({ k: 'data:image/png;base64,QQ==' });
  });
  it('readProjectFile without photos gives {}', () => {
    expect(readProjectFile(exportProject(defaultProject('wall'))).photos).toEqual({});
  });
  it('drops photo values that are not image data URLs', () => {
    const p = defaultProject('wall');
    const r = readProjectFile(exportProject(p, { a: 'data:image/jpeg;base64,AA', b: 'http://evil/x.png', c: 'data:text/html,hi' }));
    expect(r.photos).toEqual({ a: 'data:image/jpeg;base64,AA' });
  });
  it('damaged room loads as null through load and importProject', () => {
    const p = defaultProject('wall');
    (p as unknown as { room: unknown }).room = { photo: { key: 'x', width: -1, height: 5 } };
    const st = memStorage();
    st.setItem('fd:project:' + p.id, JSON.stringify(p));
    expect(createStore(st).load(p.id)!.room).toBeNull();
    expect(importProject(exportProject(p)).room).toBeNull();
  });
  it('keeps a valid room through import', () => {
    const p = defaultProject('wall');
    p.room = { photo: { key: 'k', width: 10, height: 10 }, wallHeight: 96, leftWidth: 100, rightWidth: 100, focal35: null, lines: {}, mask: null };
    expect(importProject(exportProject(p)).room).toEqual(p.room);
  });

  it('a save claims its photo and mask, so a prune may remove them once no project uses them', async () => {
    const photos = createPhotoStore(new IDBFactory());
    const photo = await photos.put(new Blob([new Uint8Array([1])], { type: 'image/jpeg' }));
    const mask = await photos.put(new Blob([new Uint8Array([2])], { type: 'image/png' }));
    expect(await prunePhotos(photos, () => new Set())).toBe(0); // unclaimed: on their way into a project
    const p = defaultProject('room');
    p.room = { photo: { key: photo, width: 10, height: 10 }, wallHeight: 96, leftWidth: 100, rightWidth: 100, focal35: null, lines: {}, mask };
    createStore(memStorage()).save(p);
    expect(await prunePhotos(photos, () => new Set([photo]))).toBe(1); // the mask was replaced since
    expect(await photos.keys()).toEqual([photo]);
  });
});

describe('typed decimals and the art ratio in saved projects', () => {
  it('round-trip through a project file', () => {
    const p = defaultProject('wall');
    p.typed = { 'wall.width': 2 };
    p.frames[0].typed = { 'art.thickness': 3 };
    p.frames[0].art.ratio = 1.5;
    p.frames[0].art.keepRatio = true;
    const back = importProject(exportProject(p));
    expect(back.typed).toEqual({ 'wall.width': 2 });
    expect(back.frames[0].typed).toEqual({ 'art.thickness': 3 });
    expect(back.frames[0].art.ratio).toBe(1.5);
    expect(back.frames[0].art.keepRatio).toBe(true);
  });

  it('bad entries from a hand-edited file are dropped', () => {
    const p = defaultProject('wall') as unknown as Record<string, unknown> & { frames: Record<string, unknown>[] };
    p.typed = { 'wall.width': 200, 'wall.height': 'x', ok: 2 };
    p.frames[0].typed = 'nope';
    (p.frames[0].art as Record<string, unknown>).ratio = -1;
    (p.frames[0].art as Record<string, unknown>).keepRatio = true;
    const back = importProject(JSON.stringify({ project: p }));
    expect(back.typed).toEqual({ ok: 2 });
    expect(back.frames[0].typed).toBeUndefined();
    expect(back.frames[0].art.ratio).toBeUndefined();
    expect(back.frames[0].art.keepRatio).toBeUndefined();
  });
});
