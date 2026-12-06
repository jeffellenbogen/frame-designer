import type { Project, ProjectMode } from '../model/types';
import { createStore, exportProject, importProject } from '../model/store';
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
}

const MODE_LABEL: Record<ProjectMode, string> = { wall: 'Plain wall', frame: 'Frame only', room: 'Room photo' };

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

export function exportProjectFile(p: Project): void {
  const url = URL.createObjectURL(new Blob([exportProject(p)], { type: 'application/json' }));
  downloadFile(`${safeFilename(p.name)}.json`, url);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
      const p = importProject(await file.text());
      const r = store.save(p);
      if (!r.ok) {
        say(r.reason === 'quota'
          ? "Couldn't import: browser storage is full. Delete or export other projects first."
          : "Couldn't save the imported project.", true);
        return;
      }
      deps.open(p);
      close();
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
    button('Export current project', () => exportProjectFile(deps.current())),
    fileInput,
  );
  dialog.append(head, toolbar, newChoice, message, list);
  document.body.append(dialog);
  draw();
  dialog.showModal();
}
