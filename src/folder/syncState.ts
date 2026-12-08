/** What the app last wrote to or read from the project folder, per project id (localStorage). */
export interface SyncRecord {
  dir: string;
  /** The browser copy's updatedAt after that write or read. */
  updatedAt: string;
  jsonHash: string;
  /** By file name: the photo store key it holds, and its hash, size and lastModified on disk. */
  files: Record<string, { hash: string; key: string; size: number; lastModified: number }>;
  /** The project's folder was gone at the last scan. */
  missing?: boolean;
}

const KEY = 'fd:folder-sync';

export function readSync(): Record<string, SyncRecord> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, SyncRecord>) : {};
  } catch {
    return {};
  }
}

export function writeSync(all: Record<string, SyncRecord>): void {
  localStorage.setItem(KEY, JSON.stringify(all));
}

export function clearSync(): void {
  localStorage.removeItem(KEY);
}

/** Sets or drops one project's record, re-reading the rest so other records are never clobbered. */
export function setRecord(id: string, rec: SyncRecord | null): void {
  const all = readSync();
  if (rec) all[id] = rec;
  else delete all[id];
  writeSync(all);
}
