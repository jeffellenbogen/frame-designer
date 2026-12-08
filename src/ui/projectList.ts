import type { Project, ProjectMode } from '../model/types';
import { defaultProject } from '../model/defaults';
import { createStore, exportProject, readProjectFile } from '../model/store';
import { claimPhotos, prunePhotos, type PhotoStore } from '../model/photoStore';
import { dataUrlToBlob, migrateArtImages, projectPhotoKeys } from '../model/projectPhotos';
import { computeFrame } from '../calc/frameGeometry';
import { button, el } from './fields';
import type { FolderControl } from './folderControl';
import { q } from './folderNotices';
import { keptOpenMessage } from './saveFlow';

export type Store = ReturnType<typeof createStore>;

export interface ProjectsDeps {
  store: Store;
  current: () => Project;
  /**
   * Switch the app to this project (the app saves the open one first). False when it didn't: the open
   * project couldn't be saved (so it stays open) or `p` is damaged; the app shows why.
   */
  open: (p: Project) => boolean;
  /** Make a fresh project in this mode, save it and open it; false as for open. */
  create: (mode: ProjectMode) => boolean;
  /** Write any pending edits of the open project now. */
  flush: () => void;
  /** The open project was deleted: drop pending edits and open another one. */
  currentDeleted: () => void;
  photos: PhotoStore;
  /** The project folder; the dialog shows its controls when the browser supports folders. */
  folder?: FolderControl;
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

/** The project's photos (room, outline, artwork) as data URLs keyed by photo key; missing ones are left out. */
export async function embeddedPhotos(p: Project, photos: PhotoStore): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const key of projectPhotoKeys(p)) {
    const blob = await photos.get(key);
    if (blob) out[key] = await blobToDataUrl(blob);
  }
  return out;
}

/** Photo keys used by the saved projects. */
export function referencedPhotoKeys(store: Store): Set<string> {
  const keys = new Set<string>();
  for (const s of store.list()) {
    const p = store.load(s.id);
    if (p) for (const k of projectPhotoKeys(p)) keys.add(k);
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

/** Moves every saved v1 project's artwork into the photo store; saves each project that changed. */
export async function migrateStoredProjects(store: Store, photos: PhotoStore): Promise<void> {
  for (const { id } of store.list()) {
    const p = store.load(id);
    if (!p) continue;
    try {
      if (await migrateArtImages(p, photos)) store.save(p);
    } catch { /* leave the project as it was; it is migrated again next start */ }
  }
}

/** Stores the file's data URL under a new photo key; null when it is missing or unreadable. */
async function restorePhoto(files: Record<string, string>, key: string, photos: PhotoStore): Promise<string | null> {
  try {
    const url = files[key];
    return url ? await photos.put(dataUrlToBlob(url)) : null;
  } catch { return null; }
}

/**
 * Reads a project file, storing its photos (room, outline, artwork) under new keys. A room whose
 * photo is missing is dropped; artwork whose image is missing is cleared. v1 files carry artwork as
 * data URLs, which are moved into the store.
 */
export async function importProjectWithPhotos(json: string, photos: PhotoStore): Promise<{ project: Project; notice: string | null }> {
  const { project, photos: files } = readProjectFile(json);
  const rekeyed = new Map<string, string | null>();
  const dropped: string[] = [];
  for (const f of project.frames) {
    const old = f.art.imageKey;
    if (!old) continue;
    if (!rekeyed.has(old)) rekeyed.set(old, await restorePhoto(files, old, photos));
    f.art.imageKey = rekeyed.get(old) ?? null;
    if (!f.art.imageKey) dropped.push(q(f.name));
  }
  await migrateArtImages(project, photos);
  const art = dropped.length ? `${dropped.length > 1 ? `${dropped.slice(0, -1).join(', ')} and ${dropped.at(-1)}` : dropped[0]}` : '';
  if (!project.room) return { project, notice: art ? `Imported — the artwork for ${art} wasn't in the file; choose it again.` : null };
  const photoKey = await restorePhoto(files, project.room.photo.key, photos);
  if (!photoKey) {
    const notice = art ? `${NO_PHOTO_NOTICE} The artwork for ${art} wasn't in the file either; choose it again.` : NO_PHOTO_NOTICE;
    return { project: { ...project, room: null }, notice };
  }
  project.room.photo.key = photoKey;
  const maskKey = project.room.mask;
  project.room.mask = maskKey ? await restorePhoto(files, maskKey, photos) : null;
  return { project, notice: art ? `Imported — the artwork for ${art} wasn't in the file; choose it again.` : null };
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
  /** The app refused to switch: the open project couldn't be saved, so it stays open and so does the dialog. */
  const keptOpen = () => say(keptOpenMessage(deps.current().name), true);

  const draw = () => {
    list.replaceChildren();
    const items = [...store.list()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (items.length === 0) list.append(el('li', 'empty', 'No saved projects.'));
    for (const s of items) {
      const isCurrent = s.id === deps.current().id;
      const missing = !!deps.folder?.missing(s.id);
      const li = el('li', `project-item${isCurrent ? ' current' : ''}`);
      const info = el('div', 'project-info');
      const when = new Date(s.updatedAt);
      info.append(
        el('span', 'project-name', s.name || 'Untitled'),
        ...(missing ? [el('span', 'project-missing', 'Missing from folder')] : []),
        el('span', 'project-meta', `${MODE_LABEL[s.mode] ?? s.mode} · ${Number.isNaN(when.getTime()) ? '' : when.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}${isCurrent ? ' · open now' : ''}`),
      );
      const actions = el('div', 'project-actions');
      actions.append(
        button('Open', () => {
          const p = store.load(s.id);
          if (!p) { say("Couldn't open that project; its saved data is missing or damaged.", true); return; }
          if (deps.open(p)) close();
          else if (isUsableProject(p)) keptOpen();
          else say("Couldn't open that project; its saved data is damaged.", true);
        }, 'btn btn-small'),
        button('Duplicate', () => {
          deps.flush();
          try {
            const copy = store.duplicate(s.id);
            deps.folder?.saved(copy);
            say(`Made “${copy.name}”.`);
          } catch (e) {
            say(e instanceof Error ? e.message : "Couldn't duplicate the project.", true);
          }
          draw();
        }, 'btn btn-small btn-quiet'),
        button('Delete', () => {
          if (!confirm(deps.folder?.inFolder(s.id)
            ? `Delete “${s.name}”? Its folder moves to Deleted projects.`
            : `Delete “${s.name}”? This can't be undone.`)) return;
          store.remove(s.id);
          deps.folder?.removed(s.id); // its folder moves to Deleted projects
          if (isCurrent) deps.currentDeleted();
          prunePhotosFor(store, deps.photos);
          say(`Deleted “${s.name}”.`);
          draw();
        }, 'btn btn-small btn-quiet btn-danger'),
      );
      if (missing) actions.prepend(...missingActions(s.id, s.name, isCurrent));
      li.append(info, actions);
      list.append(li);
    }
  };

  const missingActions = (id: string, name: string, isCurrent: boolean) => [
    button('Put back in folder', () => {
      deps.folder?.putBack(id).then(() => draw()).catch(() => say("Couldn't put the project back in the folder.", true));
    }, 'btn btn-small'),
    button('Remove', () => {
      if (!confirm(`Remove “${name}” from this browser too?`)) return;
      store.remove(id);
      deps.folder?.forget(id);
      if (isCurrent) deps.currentDeleted();
      prunePhotosFor(store, deps.photos);
      say(`Removed “${name}”.`);
      draw();
    }, 'btn btn-small btn-quiet btn-danger'),
  ];

  const folderRow = el('div', 'folder-row');
  const drawFolder = () => {
    const f = deps.folder;
    folderRow.hidden = !f || f.state() === 'unsupported';
    if (!f || folderRow.hidden) return;
    const after = (p: Promise<unknown>) => p.then(() => { drawFolder(); draw(); });
    const off = f.state() === 'disconnected' || f.state() === 'error';
    if (f.state() === 'none') {
      folderRow.replaceChildren(
        el('span', 'folder-row-label', 'Folder'),
        button('Choose folder…', () => after(f.choose()), 'btn btn-small'),
        el('span', 'folder-row-hint', 'Keep projects and photos as files in a folder you choose.'),
      );
      return;
    }
    folderRow.replaceChildren(
      el('span', 'folder-row-label', 'Folder'),
      el('span', 'folder-row-name', f.folderName() ?? ''),
      // reconnect() asks for permission before it awaits anything: the prompt needs this click.
      ...(off ? [el('span', 'folder-row-hint', 'Not connected'), button('Reconnect', () => after(f.reconnect()), 'btn btn-small btn-primary')] : []),
      ...(f.state() === 'lost' ? [el('span', 'folder-row-hint', 'Moved or renamed?'), button('Find folder…', () => after(f.choose()), 'btn btn-small btn-primary')] : []),
      ...(f.state() === 'lost' ? [] : [button('Change…', () => after(f.choose()), 'btn btn-small')]),
      button('Disconnect', () => after(f.disconnect()), 'btn btn-small btn-quiet'),
    );
  };

  const newChoice = el('div', 'new-choice');
  newChoice.hidden = true;
  newChoice.append(
    el('span', 'new-choice-label', 'Start with:'),
    ...(['wall', 'frame', 'room'] as const).map(mode => button(MODE_LABEL[mode], () => {
      if (deps.create(mode)) close(); else keptOpen();
    }, 'btn btn-small')),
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
      deps.folder?.saved(p); // opening it no longer saves it again, so the folder hears about it here
      if (!deps.open(p)) { keptOpen(); draw(); return; } // it is saved in the list, but the open one stays open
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
  dialog.append(head, folderRow, toolbar, newChoice, message, list);
  document.body.append(dialog);
  drawFolder();
  draw();
  dialog.showModal();
  deps.folder?.refresh().then(() => { drawFolder(); draw(); }).catch(() => { /* the header status shows it */ });
}
