export interface PhotoStore {
  put(blob: Blob): Promise<string>;
  get(key: string): Promise<Blob | null>;
  remove(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

/**
 * Keys put this session that no saved project has used yet (a photo or mask on its way into a
 * project). Prunes leave them alone; a save that references one claims it. Unclaimed orphans
 * survive until the next session.
 */
const unclaimed = new Set<string>();

/** The keys are now used by a saved project: prunes may judge them by references again. */
export function claimPhotos(...keys: (string | null | undefined)[]): void {
  for (const k of keys) if (k) unclaimed.delete(k);
}

/** Keys the open project's undo history can still bring back; never removed while held. */
let held = new Set<string>();

/** Replace the held set (the photos and outlines in the undo history). */
export function holdPhotos(keys: Iterable<string>): void {
  held = new Set(keys);
}

export function isPhotoHeld(key: string): boolean {
  return held.has(key);
}

const DB_NAME = 'frame-designer-photos';
const STORE = 'photos';

interface Stored { bytes: ArrayBuffer; type: string }

function readBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(blob);
  });
}

const done = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

// Photos are stored as bytes plus type rather than as Blobs, which don't clone reliably everywhere.
export function createPhotoStore(factory: IDBFactory = indexedDB): PhotoStore {
  let dbPromise: Promise<IDBDatabase> | null = null;
  function db(): Promise<IDBDatabase> {
    dbPromise ??= new Promise((resolve, reject) => {
      const open = factory.open(DB_NAME, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    return dbPromise;
  }
  const objects = async (mode: IDBTransactionMode) => (await db()).transaction(STORE, mode).objectStore(STORE);

  return {
    async put(blob) {
      const key = crypto.randomUUID();
      unclaimed.add(key); // before the write, so no prune can list it unprotected
      const value: Stored = { bytes: await readBytes(blob), type: blob.type };
      await done((await objects('readwrite')).put(value, key));
      return key;
    },
    async get(key) {
      const v = (await done((await objects('readonly')).get(key))) as Stored | undefined;
      return v ? new Blob([v.bytes], { type: v.type }) : null;
    },
    async remove(key) {
      await done((await objects('readwrite')).delete(key));
    },
    async keys() {
      return (await done((await objects('readonly')).getAllKeys())).map(String);
    },
  };
}

/**
 * Removes every stored photo no project references and that isn't still unclaimed from this
 * session or held by undo; returns how many were removed. Keys are listed before `referenced` is read, and each key
 * is checked again just before it goes, so a photo saved into a project meanwhile is kept.
 */
export async function prunePhotos(photos: PhotoStore, referenced: () => Set<string>): Promise<number> {
  const stored = await photos.keys();
  const used = referenced();
  claimPhotos(...used);
  let n = 0;
  for (const k of stored) {
    if (used.has(k) || unclaimed.has(k) || held.has(k) || referenced().has(k)) continue;
    await photos.remove(k);
    n++;
  }
  return n;
}
