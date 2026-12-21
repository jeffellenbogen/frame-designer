import type { Board, Project, ProjectMode, ShopAllowances } from './types';
import { defaultAllowances } from './defaults';
import { APP_VERSION } from '../version';
import { sanitizeRoom } from './room';
import { withCleanTyped } from './typed';
import { claimPhotos } from './photoStore';
import { projectPhotoKeys } from './projectPhotos';

export type SaveResult = { ok: true } | { ok: false; reason: 'quota' | 'unknown' };
export interface ProjectSummary { id: string; name: string; mode: ProjectMode; updatedAt: string }

const INDEX_KEY = 'fd:index';
const projectKey = (id: string) => 'fd:project:' + id;
const MODES: ProjectMode[] = ['room', 'wall', 'frame'];

function isQuota(e: unknown): boolean {
  return e instanceof DOMException && (e.name === 'QuotaExceededError' || e.code === 22);
}

export function createStore(storage: Storage) {
  function readIndex(): ProjectSummary[] {
    try {
      const v = JSON.parse(storage.getItem(INDEX_KEY) ?? '[]');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }

  function load(id: string): Project | null {
    const raw = storage.getItem(projectKey(id));
    if (raw === null) return null;
    try {
      const p: unknown = JSON.parse(raw);
      return typeof p === 'object' && p !== null ? withShopDefaults(p as Project) : null;
    } catch {
      return null;
    }
  }

  /**
   * Writes the project, stamping updatedAt. With keepStamp (a change that isn't an edit, like the
   * selected frame) the stamp and the project's place in the list stay as they were.
   */
  function save(p: Project, opts: { keepStamp?: boolean } = {}): SaveResult {
    const keep = !!opts.keepStamp && !!p.updatedAt;
    if (!keep) p.updatedAt = new Date().toISOString();
    try {
      // Project first: a failed write leaves the old copy and index intact.
      storage.setItem(projectKey(p.id), JSON.stringify(p));
      const summary: ProjectSummary = { id: p.id, name: p.name, mode: p.mode, updatedAt: p.updatedAt };
      const old = readIndex();
      const at = keep ? old.findIndex((s) => s.id === p.id) : -1;
      const index = at >= 0 ? old.map((s, i) => (i === at ? summary : s)) : [summary, ...old.filter((s) => s.id !== p.id)];
      storage.setItem(INDEX_KEY, JSON.stringify(index));
      claimPhotos(...projectPhotoKeys(p));
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: isQuota(e) ? 'quota' : 'unknown' };
    }
  }

  function remove(id: string): void {
    storage.removeItem(projectKey(id));
    storage.setItem(INDEX_KEY, JSON.stringify(readIndex().filter((s) => s.id !== id)));
  }

  function duplicate(id: string): Project {
    const src = load(id);
    if (!src) throw new Error('Project not found');
    const copy: Project = { ...structuredClone(src), id: crypto.randomUUID(), name: src.name + ' (copy)' };
    const now = new Date().toISOString();
    copy.createdAt = now;
    const r = save(copy);
    if (!r.ok) {
      throw new Error(
        r.reason === 'quota'
          ? "Couldn't duplicate: browser storage is full. Export the project to keep a copy."
          : "Couldn't duplicate the project.",
      );
    }
    return copy;
  }

  return { list: readIndex, load, save, remove, duplicate };
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const BOARD_NUMBERS = ['roughThickness', 'width', 'length', 'count'] as const;

/**
 * Fills shop fields an older or hand-edited project may lack: missing or invalid allowances,
 * sticks and orientation get their defaults, and board entries without numeric sizes are dropped.
 */
export function withShopDefaults(p: Project): Project {
  const raw = p as unknown as Record<string, unknown>;
  const boards: Board[] = (Array.isArray(raw.boards) ? raw.boards : []).filter(
    (b): b is Board => typeof b === 'object' && b !== null && BOARD_NUMBERS.every((k) => num((b as Record<string, unknown>)[k])),
  ).map((b) => ({
    ...b,
    id: typeof b.id === 'string' ? b.id : crypto.randomUUID(),
    label: typeof b.label === 'string' ? b.label : 'Board',
    nominal: typeof b.nominal === 'string' ? b.nominal : 'custom',
  }));
  const def = defaultAllowances();
  const given = typeof raw.allowances === 'object' && raw.allowances !== null ? raw.allowances as Record<string, unknown> : {};
  const allowances = Object.fromEntries(
    (Object.keys(def) as (keyof ShopAllowances)[]).map((k) => [k, num(given[k]) ? given[k] : def[k]]),
  ) as unknown as ShopAllowances;
  const frames = (Array.isArray(raw.frames) ? p.frames : []).map((f) => {
    if (typeof f !== 'object' || f === null || typeof f.art !== 'object' || f.art === null) return f;
    const art = { ...f.art };
    if (!(typeof art.ratio === 'number' && Number.isFinite(art.ratio) && art.ratio > 0)) delete art.ratio;
    if (art.keepRatio !== true || art.ratio === undefined) delete art.keepRatio;
    return withCleanTyped({ ...f, art });
  });
  return {
    ...withCleanTyped(p),
    frames,
    boards: boards.map(withCleanTyped),
    allowances,
    sticks: raw.sticks === 2 ? 2 : 1,
    orientation: raw.orientation === 'face' || raw.orientation === 'edge' ? raw.orientation : 'auto',
    room: sanitizeRoom(raw.room),
  };
}

export function exportProject(p: Project, photos?: Record<string, string>): string {
  const wrapper: Record<string, unknown> = { app: 'frame-designer', appVersion: APP_VERSION, project: p };
  if (photos && Object.keys(photos).length > 0) wrapper.photos = photos;
  return JSON.stringify(wrapper, null, 2);
}

export function importProject(json: string): Project {
  return readProjectFile(json).project;
}

export function readProjectFile(json: string): { project: Project; photos: Record<string, string> } {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('This is not a valid project file (could not read it as JSON).');
  }
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!isObj(data)) throw new Error('This is not a valid project file.');
  const candidate = 'project' in data ? data.project : data;
  if (!isObj(candidate)) throw new Error('This is not a valid project file.');
  if (candidate.schemaVersion !== 1 && candidate.schemaVersion !== 2) {
    throw new Error('Unsupported project file version (not a valid project for this app version).');
  }
  if (
    !Array.isArray(candidate.frames) ||
    !isObj(candidate.wall) ||
    !MODES.includes(candidate.mode as ProjectMode)
  ) {
    throw new Error('This is not a valid project file (missing frames, wall, or mode).');
  }
  const photos: Record<string, string> = {};
  if (isObj(data.photos)) {
    for (const [k, v] of Object.entries(data.photos)) {
      if (typeof v === 'string' && v.startsWith('data:image/')) photos[k] = v;
    }
  }
  const project = withShopDefaults({ ...(candidate as unknown as Project), id: crypto.randomUUID() });
  return { project, photos };
}
