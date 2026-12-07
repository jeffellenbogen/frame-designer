import type { Project, ProjectMode } from '../model/types';
import { defaultProject } from '../model/defaults';
import { createStore, exportProject, readProjectFile } from '../model/store';
import { claimPhotos, prunePhotos, type PhotoStore } from '../model/photoStore';
import { computeFrame } from '../calc/frameGeometry';
import { button, el } from './fields';

export type Store = ReturnType<typeof createStore>;

export interface ProjectsDeps {
  store: Store;
  current: () => Project;
  /** Switch the app to this project (the app flushes its pending save first). */
  open: (p: Project) => void;
  /** Make a fresh project in this mode, save it and open it. */
  create: (mode: ProjectMode) => void;
  /** Write any pending edits of the open project now. */
  flush: () => void;
  /** The open project was deleted: drop pending edits and open another one. */
  currentDeleted: () => void;
  photos: PhotoStore;
}

const LAST_KEY = 'fd:last';
export const NEW_NAME = 'Untitled frame';

const NO_PHOTO_NOTICE = "Imported — the room photo wasn't in the file; choose it again.";
const MODE_LABEL: Record<ProjectMode, string> = { wall: 'Plain wall', frame: 'Frame only', room: 'Room photo' };

const finite = (...xs: unknown[]) => xs.every(x => typeof x === 'number' && Number.isFinite(x));

/**
 * Deep check that a loaded or imported project can be shown: every frame computes to finite
 * dimensions and has a finite placement, and the wall has a finite size. Never throws.
 */
export function isUsableProject(p: Project): boolean {
  try {
    if (!finite(p.wall.width, p.wall.height) || !Array.isArray(p.frames)) return false;
    return p.frames.every(f => {
      const d = computeFrame(f);
      return finite(d.outer.width, d.outer.height, d.package.width, d.package.height, d.stack, d.rabbetDepth, d.frontLip)
        && finite(f.placement.x, f.placement.y);
    });
  } catch {
    return false;
  }
}

export function newProject(mode: ProjectMode): Project {
  const p = defaultProject(mode);
  p.name = NEW_NAME;
  return p;
}

/** Storage may be full or blocked; remembering the last project is best-effort. */
export function rememberLast(id: string): void {
  try { localStorage.setItem(LAST_KEY, id); } catch { /* ignore */ }
}

/** Last opened project, else the newest usable one, else a fresh one. Damaged saves are skipped. */
export function initialProject(store: Store): Project {
  let last: string | null = null;
  try { last = localStorage.getItem(LAST_KEY); } catch { /* ignore */ }
  const ids = [...(last ? [last] : []), ...store.list().map(s => s.id)];
  for (const id of ids) {
    const p = store.load(id);
    if (p && isUsableProject(p)) return p;
  }
  const p = newProject('wall');
  store.save(p);
  return p;
}

export function downloadFile(filename: string, href: string): void {
  const a = el('a');
  a.href = href;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
}

export function safeFilename(name: string): string {
  return name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'frame-project';
}

const blobToDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result as string);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

function dataUrlToBlob(url: string): Blob {
  const comma = url.indexOf(',');
  const head = url.slice(5, comma), body = url.slice(comma + 1);
  const type = head.split(';')[0];
  if (!head.endsWith(';base64')) return new Blob([decodeURIComponent(body)], { type });
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** The project's room photo as data URLs keyed by its photo key; empty when there is none to embed. */
export async function embeddedPhotos(p: Project, photos: PhotoStore): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const key of [p.room?.photo.key, p.room?.mask]) {
    const blob = key ? await photos.get(key) : null;
    if (key && blob) out[key] = await blobToDataUrl(blob);
  }
  return out;
}

/** Photo keys used by the saved projects. */
export function referencedPhotoKeys(store: Store): Set<string> {
  const keys = new Set<string>();
  for (const s of store.list()) {
    const room = store.load(s.id)?.room;
    if (room?.photo.key) keys.add(room.photo.key);
    if (room?.mask) keys.add(room.mask);
  }
  return keys;
}

/** Drops stored photos no saved project (or `keep`) uses. Best-effort: errors are ignored. */
export function prunePhotosFor(store: Store, photos: PhotoStore, keep?: string): void {
  prunePhotos(photos, () => {
    const used = referencedPhotoKeys(store);
    if (keep) used.add(keep);
    return used;
  }).catch(() => { /* ignore */ });
}

export async function exportProjectFile(p: Project, photos: PhotoStore): Promise<void> {
  const url = URL.createObjectURL(new Blob([exportProject(p, await embeddedPhotos(p, photos))], { type: 'application/json' }));
  downloadFile(`${safeFilename(p.name)}.json`, url);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Reads a project file, storing its room photo under a new key; a room whose photo is missing is dropped. */
export async function importProjectWithPhotos(json: string, photos: PhotoStore): Promise<{ project: Project; notice: string | null }> {
  const { project, photos: files } = readProjectFile(json);
  if (!project.room) return { project, notice: null };
  let blob: Blob | null = null;
  try {
    const url = files[project.room.photo.key];
    if (url) blob = dataUrlToBlob(url);
  } catch { /* unreadable data: treated as missing */ }
  if (!blob) return { project: { ...project, room: null }, notice: NO_PHOTO_NOTICE };
  project.room.photo.key = await photos.put(blob);
  const maskKey = project.room.mask;
  project.room.mask = null;
  if (maskKey) {
    try {
      const url = files[maskKey];
      if (url) project.room.mask = await photos.put(dataUrlToBlob(url));
    } catch { /* unreadable mask: treated as missing */ }
  }
  return { project, notice: null };
}

/** Modal list of saved projects: open, new, duplicate, delete, import, export. */
export function openProjectsDialog(deps: ProjectsDeps): void {
  const { store } = deps;
  deps.flush();
  const dialog = el('dialog', 'projects-dialog');
  const message = el('p', 'dialog-message');
  const list = el('ul', 'project-list');
  const close = () => dialog.close();
  dialog.addEventListener('close', () => dialog.remove());

  const say = (text: string, error = false) => {
    message.textContent = text;
    message.className = `dialog-message${error ? ' error' : ''}`;
  };

  const draw = () => {
    list.replaceChildren();
    const items = [...store.list()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (items.length === 0) list.append(el('li', 'empty', 'No saved projects.'));
    for (const s of items) {
      const isCurrent = s.id === deps.current().id;
      const li = el('li', `project-item${isCurrent ? ' current' : ''}`);
      const info = el('div', 'project-info');
      const when = new Date(s.updatedAt);
      info.append(
        el('span', 'project-name', s.name || 'Untitled'),
        el('span', 'project-meta', `${MODE_LABEL[s.mode] ?? s.mode} · ${Number.isNaN(when.getTime()) ? '' : when.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}${isCurrent ? ' · open now' : ''}`),
      );
      const actions = el('div', 'project-actions');
      actions.append(
        button('Open', () => {
          const p = store.load(s.id);
          if (!p) { say("Couldn't open that project; its saved data is missing or damaged.", true); return; }
          deps.open(p);
          close();
        }, 'btn btn-small'),
        button('Duplicate', () => {
          deps.flush();
          try {
            const copy = store.duplicate(s.id);
            say(`Made “${copy.name}”.`);
          } catch (e) {
            say(e instanceof Error ? e.message : "Couldn't duplicate the project.", true);
          }
          draw();
        }, 'btn btn-small btn-quiet'),
        button('Delete', () => {
          if (!confirm(`Delete “${s.name}”? This can't be undone.`)) return;
          store.remove(s.id);
          if (isCurrent) deps.currentDeleted();
          prunePhotosFor(store, deps.photos);
          say(`Deleted “${s.name}”.`);
          draw();
        }, 'btn btn-small btn-quiet btn-danger'),
      );
      li.append(info, actions);
      list.append(li);
    }
  };

  const newChoice = el('div', 'new-choice');
  newChoice.hidden = true;
  newChoice.append(
    el('span', 'new-choice-label', 'Start with:'),
    button('Plain wall', () => { deps.create('wall'); close(); }, 'btn btn-small'),
    button('Frame only', () => { deps.create('frame'); close(); }, 'btn btn-small'),
    button('Room photo', () => { deps.create('room'); close(); }, 'btn btn-small'),
  );

  const fileInput = el('input');
  fileInput.type = 'file';
  fileInput.accept = 'application/json,.json';
  fileInput.hidden = true;
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const { project: p, notice } = await importProjectWithPhotos(await file.text(), deps.photos);
      const r = isUsableProject(p) ? store.save(p) : null;
      if (!r?.ok) {
        claimPhotos(p.room?.photo.key, p.room?.mask); // the photo just stored belongs to nothing
        prunePhotosFor(store, deps.photos);
        say(!r ? "That file isn't a valid frame project."
          : r.reason === 'quota' ? "Couldn't import: browser storage is full. Delete or export other projects first."
          : "Couldn't save the imported project.", true);
        return;
      }
      deps.open(p);
      if (!notice) { close(); return; }
      say(notice); // stays open so the notice is seen; the imported project is open behind
      draw();
    } catch (e) {
      say(e instanceof Error ? e.message : "Couldn't import that file.", true);
    }
  });

  const head = el('div', 'dialog-head');
  head.append(el('h2', '', 'Projects'), button('Close', close, 'btn btn-quiet'));
  const toolbar = el('div', 'dialog-toolbar');
  toolbar.append(
    button('New project', () => { newChoice.hidden = !newChoice.hidden; }, 'btn btn-primary'),
    button('Import file…', () => fileInput.click()),
    button('Export current project', () => {
      exportProjectFile(deps.current(), deps.photos).catch(() => say("Couldn't export the project.", true));
    }),
    fileInput,
  );
  dialog.append(head, toolbar, newChoice, message, list);
  document.body.append(dialog);
  draw();
  dialog.showModal();
}
