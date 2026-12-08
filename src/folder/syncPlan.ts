import type { Project } from '../model/types';
import type { FolderFiles } from './format';

/** Pure helpers for the folder sync engine. */

export const JSON_FILE = 'project.json';

const TYPE_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', heic: 'image/heic', webp: 'image/webp' };

/** The MIME type a file name's extension stands for (the inverse of extFor); '' when unknown. */
export function typeOfName(name: string): string {
  return TYPE_BY_EXT[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? '';
}

export function readText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') return blob.text();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsText(blob);
  });
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const projectOf = (data: unknown): Obj | null => (isObj(data) ? (isObj(data.project) ? data.project : data) : null);

/** The project id written in a project.json text; null when it has none or can't be read. */
export function jsonId(text: string): string | null {
  try {
    const id = projectOf(JSON.parse(text))?.id;
    return typeof id === 'string' && id !== '' ? id : null;
  } catch {
    return null;
  }
}

/** The project name written in a project.json text; null when it has none or can't be read. */
export function jsonName(text: string): string | null {
  try {
    const name = projectOf(JSON.parse(text))?.name;
    return typeof name === 'string' ? name : null;
  } catch {
    return null;
  }
}

/** The same project.json text with the project's id replaced; everything else is kept. */
export function withNewId(text: string, id: string): string {
  const data: unknown = JSON.parse(text);
  projectOf(data)!.id = id;
  return JSON.stringify(data, null, 2);
}

/** Every photo file name a project.json refers to. */
export function referencedFiles(files: FolderFiles): string[] {
  const out = new Set<string>();
  if (files.room) out.add(files.room);
  if (files.outline) out.add(files.outline);
  for (const n of Object.values(files.art)) out.add(n);
  return [...out];
}

/** Each planned photo file with the photo store key it holds. */
export function slots(p: Project, files: FolderFiles): { name: string; key: string }[] {
  const out: { name: string; key: string }[] = [];
  if (p.room && files.room) out.push({ name: files.room, key: p.room.photo.key });
  if (p.room?.mask && files.outline) out.push({ name: files.outline, key: p.room.mask });
  for (const f of p.frames) {
    const n = files.art[f.id];
    if (n && f.art.imageKey) out.push({ name: n, key: f.art.imageKey });
  }
  return out;
}

/** "<name> (conflict copy YYYY-MM-DD)", in local time. */
export function conflictName(name: string, d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${name} (conflict copy ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())})`;
}

/** Thrown by a sync job that stopped because its engine is no longer the live one (SyncDeps.alive). */
export class SyncStopped extends Error {
  constructor() {
    super('Folder sync stopped: the folder was changed or disconnected.');
    this.name = 'SyncStopped';
  }
}
