import { DELETED_DIR, uniqueName } from './format';

export interface FileInfo { name: string; size: number; lastModified: number }

export interface ProjectFolder {
  name: string;
  /** Top-level folders, excluding DELETED_DIR. */
  listDirs(): Promise<string[]>;
  /** Files directly inside `dir`; [] when it is missing. */
  listFiles(dir: string): Promise<FileInfo[]>;
  /** null when the folder or file is missing. */
  read(dir: string, file: string): Promise<Blob | null>;
  /** Creates `dir` as needed. */
  write(dir: string, file: string, data: Blob | string): Promise<void>;
  /** Moves a file, or a whole folder, into DELETED_DIR under a unique name. Nothing is ever deleted. */
  retire(dir: string, file?: string): Promise<void>;
  /** Moves every file of `from` into `to`. */
  renameDir(from: string, to: string): Promise<void>;
}

const asBlob = (d: Blob | string): Blob => (typeof d === 'string' ? new Blob([d]) : d);

interface Entry { data: Blob; lastModified: number }

export function memoryFolder(name = 'Frame Designer'): ProjectFolder & { failing: boolean } {
  const dirs = new Map<string, Map<string, Entry>>();
  const folder = {
    name,
    failing: false,
    async listDirs() {
      guard();
      return [...dirs.keys()].filter((d) => d !== DELETED_DIR && !d.startsWith(`${DELETED_DIR}/`));
    },
    async listFiles(dir: string) {
      guard();
      return [...(dirs.get(dir) ?? [])].map(([n, e]) => ({ name: n, size: e.data.size, lastModified: e.lastModified }));
    },
    async read(dir: string, file: string) {
      guard();
      return dirs.get(dir)?.get(file)?.data ?? null;
    },
    async write(dir: string, file: string, data: Blob | string) {
      guard();
      let d = dirs.get(dir);
      if (!d) dirs.set(dir, (d = new Map()));
      d.set(file, { data: asBlob(data), lastModified: Date.now() });
    },
    async retire(dir: string, file?: string) {
      guard();
      const d = dirs.get(dir);
      if (!d) return;
      if (file === undefined) {
        // A whole folder lands inside Deleted projects as a subfolder (keyed `Deleted projects/<name>` here).
        dirs.set(`${DELETED_DIR}/${uniqueName(dir, binNames())}`, d);
        dirs.delete(dir);
        return;
      }
      const e = d.get(file);
      if (!e) return;
      let bin = dirs.get(DELETED_DIR);
      if (!bin) dirs.set(DELETED_DIR, (bin = new Map()));
      bin.set(uniqueName(`${dir} ${file}`, binNames()), e);
      d.delete(file);
    },
    async renameDir(from: string, to: string) {
      guard();
      const d = dirs.get(from);
      if (!d) return;
      const target = dirs.get(to) ?? new Map<string, Entry>();
      for (const [n, e] of d) target.set(n, e);
      dirs.set(to, target);
      if (from !== to) dirs.delete(from);
    },
  };
  function guard(): void {
    if (folder.failing) throw new Error('Folder unavailable');
  }
  /** Names taken inside Deleted projects: files and subfolders share one namespace. */
  function binNames(): Set<string> {
    const prefix = `${DELETED_DIR}/`;
    const names = new Set(dirs.get(DELETED_DIR)?.keys());
    for (const k of dirs.keys()) if (k.startsWith(prefix)) names.add(k.slice(prefix.length));
    return names;
  }
  return folder;
}

// ---- Real folder (File System Access API) ----

interface IterableDir {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
}
type MovableHandle = FileSystemHandle & { move?(dest: FileSystemDirectoryHandle, name?: string): Promise<void> };

const isNotFound = (e: unknown): boolean => e instanceof DOMException && e.name === 'NotFoundError';

export function directoryFolder(handle: FileSystemDirectoryHandle): ProjectFolder {
  async function dirOf(name: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
    try {
      return await handle.getDirectoryHandle(name, { create });
    } catch (e) {
      if (!create && isNotFound(e)) return null;
      throw e;
    }
  }
  async function fileOf(d: FileSystemDirectoryHandle, name: string): Promise<File | null> {
    try {
      return await (await d.getFileHandle(name)).getFile();
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  }
  async function putFile(d: FileSystemDirectoryHandle, name: string, data: Blob | string): Promise<void> {
    const w = await (await d.getFileHandle(name, { create: true })).createWritable();
    try {
      await w.write(data);
    } finally {
      await w.close();
    }
  }
  async function names(d: FileSystemDirectoryHandle): Promise<Set<string>> {
    const out = new Set<string>();
    for await (const [n] of (d as unknown as IterableDir).entries()) out.add(n);
    return out;
  }
  async function copyDir(from: FileSystemDirectoryHandle, to: FileSystemDirectoryHandle): Promise<void> {
    for await (const [n, h] of (from as unknown as IterableDir).entries()) {
      if (h.kind === 'file') {
        await putFile(to, n, await (h as FileSystemFileHandle).getFile());
      } else {
        await copyDir(h as FileSystemDirectoryHandle, await to.getDirectoryHandle(n, { create: true }));
      }
    }
  }
  async function bin(): Promise<FileSystemDirectoryHandle> {
    return handle.getDirectoryHandle(DELETED_DIR, { create: true });
  }
  return {
    name: handle.name,
    async listDirs() {
      const out: string[] = [];
      for await (const [n, h] of (handle as unknown as IterableDir).entries()) {
        if (h.kind === 'directory' && n !== DELETED_DIR) out.push(n);
      }
      return out;
    },
    async listFiles(dir) {
      const d = await dirOf(dir, false);
      if (!d) return [];
      const out: FileInfo[] = [];
      for await (const [n, h] of (d as unknown as IterableDir).entries()) {
        if (h.kind !== 'file') continue;
        const f = await (h as FileSystemFileHandle).getFile();
        out.push({ name: n, size: f.size, lastModified: f.lastModified });
      }
      return out;
    },
    async read(dir, file) {
      const d = await dirOf(dir, false);
      return d ? fileOf(d, file) : null;
    },
    async write(dir, file, data) {
      const d = await dirOf(dir, true);
      await putFile(d!, file, data);
    },
    async retire(dir, file) {
      const d = await dirOf(dir, false);
      if (!d) return;
      const b = await bin();
      const taken = await names(b);
      if (file === undefined) {
        const target = await b.getDirectoryHandle(uniqueName(dir, taken), { create: true });
        await copyDir(d, target);
        await handle.removeEntry(dir, { recursive: true });
        return;
      }
      const f = await fileOf(d, file);
      if (!f) return;
      await putFile(b, uniqueName(`${dir} ${file}`, taken), f);
      await d.removeEntry(file);
    },
    async renameDir(from, to) {
      const d = await dirOf(from, false);
      if (!d || from === to) return;
      const m = d as unknown as MovableHandle;
      if (typeof m.move === 'function' && !(await dirOf(to, false))) {
        try {
          await m.move(handle, to);
          return;
        } catch {
          // fall through to copy-then-remove
        }
      }
      const target = await handle.getDirectoryHandle(to, { create: true });
      await copyDir(d, target);
      await handle.removeEntry(from, { recursive: true });
    },
  };
}
