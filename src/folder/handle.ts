const DB_NAME = 'frame-designer-folder';
const STORE = 'handle';
const KEY = 'folder';

type PermissionHandle = FileSystemDirectoryHandle & {
  queryPermission(d: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(d: { mode: 'readwrite' }): Promise<PermissionState>;
};

const done = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

function open(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function folderSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

/** Shows the folder picker; null when the user cancels. */
export async function pickFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const w = window as unknown as { showDirectoryPicker(o: { mode: 'readwrite' }): Promise<FileSystemDirectoryHandle> };
    return await w.showDirectoryPicker({ mode: 'readwrite' });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return null;
    throw e;
  }
}

export async function savedHandle(factory: IDBFactory = indexedDB): Promise<FileSystemDirectoryHandle | null> {
  const db = await open(factory);
  try {
    const v = await done(db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY));
    return (v as FileSystemDirectoryHandle | undefined) ?? null;
  } finally {
    db.close();
  }
}

export async function saveHandle(h: FileSystemDirectoryHandle | null, factory: IDBFactory = indexedDB): Promise<void> {
  const db = await open(factory);
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    await (h ? done(store.put(h, KEY)) : done(store.delete(KEY)));
  } finally {
    db.close();
  }
}

/** ask=true calls requestPermission, which needs a user gesture. */
export async function permission(h: FileSystemDirectoryHandle, ask: boolean): Promise<'granted' | 'denied' | 'prompt'> {
  const p = h as PermissionHandle;
  const opts = { mode: 'readwrite' } as const;
  return ask ? p.requestPermission(opts) : p.queryPermission(opts);
}

/**
 * False when the folder is gone from where the handle points (moved, renamed or deleted in Finder).
 * Any other failure counts as reachable: the sync reports it.
 */
export async function reachable(h: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    const it = (h as unknown as { keys(): AsyncIterator<string> }).keys();
    await it.next();
    return true;
  } catch (e) {
    return (e as { name?: string } | null)?.name !== 'NotFoundError';
  }
}
