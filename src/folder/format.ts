import type { Project } from '../model/types';
import { readProjectFile } from '../model/store';
import { APP_VERSION } from '../version';

export const DELETED_DIR = 'Deleted projects';

export function safeName(name: string): string {
  const s = name
    // eslint-disable-next-line no-control-regex
    .replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+/, '')
    .slice(0, 80)
    .trim();
  return s === '' ? 'Untitled' : s;
}

export function uniqueName(base: string, taken: Set<string>): string {
  const lower = new Set([...taken].map((t) => t.toLowerCase()));
  lower.add(DELETED_DIR.toLowerCase());
  if (!lower.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const c = `${base} (${n})`;
    if (!lower.has(c.toLowerCase())) return c;
  }
}

export function extFor(type: string): string {
  switch (type) {
    case 'image/jpeg': return 'jpg';
    case 'image/png': return 'png';
    case 'image/heic': return 'heic';
    case 'image/webp': return 'webp';
    default: return 'bin';
  }
}

export interface FolderFiles { room: string | null; outline: string | null; art: Record<string, string> }

export function planFiles(p: Project, types: Record<string, string>): FolderFiles {
  const files: FolderFiles = { room: null, outline: null, art: {} };
  if (p.room) {
    files.room = `room.${extFor(types[p.room.photo.key] ?? '')}`;
    files.outline = p.room.mask ? 'outline.png' : null;
  }
  const taken = new Set<string>();
  for (const f of p.frames) {
    if (!f.art.imageKey) continue;
    const ext = extFor(types[f.art.imageKey] ?? '');
    const base = `art - ${safeName(f.name)}`;
    let name = `${base}.${ext}`;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n}).${ext}`;
    taken.add(name.toLowerCase());
    files.art[f.id] = name;
  }
  return files;
}

export function toFolderJson(p: Project, files: FolderFiles): string {
  const copy = structuredClone(p) as Project;
  if (copy.room) {
    (copy.room.photo as Record<string, unknown>).file = files.room;
    copy.room.photo.key = '';
    copy.room.mask = files.outline;
  }
  for (const f of copy.frames) {
    const art = f.art as Record<string, unknown>;
    art.imageFile = files.art[f.id] ?? null;
    art.imageKey = null;
  }
  return JSON.stringify({ app: 'frame-designer', appVersion: APP_VERSION, project: copy }, null, 2);
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export function fromFolderJson(text: string): { project: Project; files: FolderFiles } {
  let data: unknown;
  try { data = JSON.parse(text); } catch {
    throw new Error('This is not a valid project file (could not read it as JSON).');
  }
  const cand = isObj(data) ? (isObj(data.project) ? data.project : data) : null;
  if (!cand) throw new Error('This is not a valid project file.');
  const files: FolderFiles = { room: null, outline: null, art: {} };
  const copy = structuredClone(cand) as Obj;
  // The room validator needs a non-empty photo key; use a placeholder and reset it afterwards.
  if (isObj(copy.room) && isObj(copy.room.photo)) {
    const photo = copy.room.photo;
    if (typeof photo.file === 'string' && photo.file !== '') files.room = photo.file;
    delete photo.file;
    photo.key = 'pending';
    if (typeof copy.room.mask === 'string' && copy.room.mask !== '') files.outline = copy.room.mask;
    copy.room.mask = null;
  }
  const origFrames = Array.isArray(copy.frames) ? copy.frames : [];
  for (const f of origFrames) {
    if (!isObj(f) || !isObj(f.art)) continue;
    if (typeof f.art.imageFile === 'string' && f.art.imageFile !== '' && typeof f.id === 'string') {
      files.art[f.id] = f.art.imageFile;
    }
    delete f.art.imageFile;
    f.art.imageKey = null;
  }
  const { project } = readProjectFile(JSON.stringify({ project: copy }));
  if (typeof cand.id === 'string') project.id = cand.id;
  if (project.room) {
    project.room.photo.key = '';
    project.room.mask = null;
  } else {
    files.room = null;
    files.outline = null;
  }
  return { project, files };
}
