import { describe, it, expect } from 'vitest';
import { createStore, exportProject, importProject } from '../src/model/store';
import { defaultProject } from '../src/model/defaults';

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
