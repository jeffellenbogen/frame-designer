import type { FrameDims, FrameSpec, Project, ProjectMode } from '../model/types';
import { defaultFrame } from '../model/defaults';
import { createStore } from '../model/store';
import { createPhotoStore } from '../model/photoStore';
import { setArtSource } from '../scene/frameMesh';
import { computeFrame } from '../calc/frameGeometry';
import { clampPlacement, wallSizeFor } from '../scene/placement';
import { Viewport, type ViewName } from '../scene/viewport';
import { Closeup, type CloseupView } from '../scene/closeup';
import { APP_VERSION } from '../version';
import { formatSize } from '../units';
import { createRoomController, stageHintText, viewChoices } from './roomPanel';
import { createForegroundController } from './foreground';
import { button, el, inchField, section, swatchField } from './fields';
import { renderFrameForm, type FrameForm } from './frameForm';
import { openShopSheetView } from './shopSheet';
import { createUndoController } from './undo';
import { renderDerived, renderWarnings } from './derivedPanel';
import { createFolderControl } from './folderControl';
import {
  NEW_NAME, downloadFile, initialProject, isUsableProject, migrateStoredProjects, newProject, openProjectsDialog,
  rememberLast, safeFilename,
} from './projectList';

const SAVE_MS = 500;
const QUOTA_MSG = "Couldn't save to this browser (storage full). Export the project to keep a copy.";
const SAVE_FAIL_MSG = "Couldn't save to this browser. Export the project to keep a copy.";
const WALL_COLORS = [
  { label: 'Warm white', value: '#ece8e1' },
  { label: 'Gallery white', value: '#f4f3ef' },
  { label: 'Greige', value: '#d6cfc4' },
  { label: 'Sage', value: '#b9c2ae' },
  { label: 'Slate', value: '#6f7780' },
  { label: 'Charcoal', value: '#3b3a38' },
];

/** Segmented button group; `set` marks the active value. */
function segmented<T extends string>(items: { label: string; value: T; disabled?: string }[], onPick: (v: T) => void): { el: HTMLElement; set: (v: T) => void } {
  const root = el('div', 'seg');
  const buttons = items.map(it => {
    const b = button(it.label, () => onPick(it.value), 'seg-btn');
    b.dataset.value = it.value;
    if (it.disabled) {
      b.disabled = true;
      b.title = it.disabled;
      const wrap = el('span', 'seg-disabled');
      wrap.title = it.disabled; // disabled buttons don't always show their own tooltip
      wrap.append(b);
      root.append(wrap);
    } else root.append(b);
    return b;
  });
  const set = (v: T) => buttons.forEach(b => b.classList.toggle('active', b.dataset.value === v));
  return { el: root, set };
}

export async function mountApp(root: HTMLElement): Promise<void> {
  const store = createStore(localStorage);
  const photos = createPhotoStore();
  setArtSource(k => photos.get(k));
  await migrateStoredProjects(store, photos);
  let project = initialProject(store);
  let dims = new Map<string, FrameDims>();
  let form: FrameForm | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const folder = createFolderControl({
    store, photos, current: () => project, notify: showBanner, flush: () => { if (saveTimer !== undefined) flushSave(); },
    reopen: p => { clearTimeout(saveTimer); saveTimer = undefined; openProject(p); }, // flush ran first; edits were kept as a copy
  });

  // ---------- layout ----------
  root.replaceChildren();
  root.classList.add('app');
  const header = el('header', 'app-header');
  const banner = el('div', 'banner');
  banner.hidden = true;
  const bannerText = el('span', 'banner-text');
  banner.append(bannerText, button('Dismiss', () => { banner.hidden = true; }, 'btn btn-quiet btn-small'));
  const left = el('aside', 'panel panel-left');
  const stage = el('main', 'stage');
  const right = el('aside', 'panel panel-right');
  const body = el('div', 'app-body');
  body.append(left, stage, right);
  root.append(header, banner, body);

  // header
  const brand = el('div', 'brand');
  brand.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h18l-4 4H7v10l-4 4z" /><path d="M21 3v18H3l4-4h10V7z" opacity=".45"/></svg>';
  brand.append(el('span', 'brand-name', 'Frame Designer'));
  const nameInput = el('input', 'project-name-input');
  nameInput.type = 'text';
  nameInput.setAttribute('aria-label', 'Project name');
  nameInput.addEventListener('input', () => { project.name = nameInput.value; scheduleSave(); });
  nameInput.addEventListener('blur', () => {
    if (!nameInput.value.trim()) { project.name = NEW_NAME; nameInput.value = NEW_NAME; scheduleSave(); }
  });
  const modes = segmented<ProjectMode>([
    { label: 'Frame only', value: 'frame' },
    { label: 'Plain wall', value: 'wall' },
    { label: 'Room photo', value: 'room' },
  ], m => {
    if (m === project.mode) return;
    project.mode = m;
    rebuild();
  });
  const actions = el('div', 'header-actions');
  actions.append(
    button('Projects', () => openProjectsDialog({
      store,
      current: () => project,
      open: p => openProject(p),
      create: mode => { const p = newProject(mode); openProject(p); flushSave(); },
      flush: flushSave,
      photos,
      folder,
      currentDeleted: () => {
        clearTimeout(saveTimer);
        saveTimer = undefined;
        const next = store.list().map(s => store.load(s.id)).find((p): p is Project => !!p && isUsableProject(p));
        openProject(next ?? newProject('wall'));
        flushSave();
      },
    })),
    button('Export PNG', () => downloadFile(`${safeFilename(project.name)}.png`, viewport.exportPng())),
    button('Shop sheet', () => openShopSheet(), 'btn btn-primary'),
    folder.status,
    el('span', 'version', `v${APP_VERSION}`),
  );
  header.append(brand, nameInput, modes.el, actions);

  // stage
  const viewportHost = el('div', 'viewport');
  let views = segmented<ViewName>([], () => {});
  let viewsKey = '';
  const stageHint = el('div', 'stage-hint');
  stage.append(viewportHost, views.el, stageHint);
  const viewport = new Viewport(viewportHost);
  const undo = createUndoController({
    project: () => project, flush: flushSave, pointerHost: viewportHost,
    restore: p => { project = { ...p, updatedAt: project.updatedAt }; rebuild(); flushSave(); }, // keep the save stamp
  });
  actions.prepend(undo.el);
  const changed = () => { recompute('all'); refresh(); flushSave(); };
  const foreground = createForegroundController({
    project: () => project, photos, store, viewport, changed, photo: (key) => room.photo(key), error: showBanner,
  });
  const room = createRoomController({ project: () => project, photos, store, viewport, error: showBanner, changed, foreground });

  // right panel
  const closeupHost = el('div', 'closeup');
  const closeupViews = segmented<CloseupView>([
    { label: 'Front', value: 'front' },
    { label: 'Corner', value: 'corner' },
    { label: 'Section', value: 'section' },
  ], v => { closeup.setView(v); closeupViews.set(v); });
  closeupViews.el.classList.add('seg-small');
  closeupViews.set('front');
  const derivedBox = el('div', 'derived');
  const warningsBox = el('div', 'warnings');
  const card = (title: string, ...kids: Node[]) => {
    const c = el('section', 'card');
    c.append(el('h3', 'card-title', title), ...kids);
    return c;
  };
  right.append(card('Close-up', closeupHost, closeupViews.el), card('Derived values', derivedBox), card('Warnings', warningsBox));
  const closeup = new Closeup(closeupHost);

  viewport.onSelect = id => {
    if (id === project.selectedFrameId) return;
    project.selectedFrameId = id;
    rebuildLeft();
    refresh();
    scheduleSave();
  };
  viewport.onMove = (id, p) => {
    const f = project.frames.find(x => x.id === id);
    if (!f) return;
    const wallChanged = !!p.wall && p.wall !== (f.placement.wall === 'left' ? 'left' : 'right');
    f.placement = { ...f.placement, x: p.x, y: p.y, ...(p.wall ? { wall: p.wall } : {}) };
    commit(f.id);
    if (wallChanged) rebuildLeft(); // so the Wall select reads the new wall
  };

  // ---------- state flow ----------
  function selected(): FrameSpec | null {
    return project.frames.find(f => f.id === project.selectedFrameId) ?? null;
  }

  function fixSelection(): void {
    if (!project.frames.some(f => f.id === project.selectedFrameId)) project.selectedFrameId = project.frames[0]?.id ?? null;
  }

  /**
   * computeFrame for every frame, then keep the edited frames' stored placements on their wall:
   * one frame (by id), every frame ('all', the wall changed), or none (opening a project or switching
   * modes, so a room placement isn't rewritten to fit the plain wall; the views clamp for display).
   */
  function recompute(clamp: string | 'all' | 'none' = 'none'): void {
    dims = new Map(project.frames.map(f => [f.id, computeFrame(f)]));
    for (const f of project.frames) {
      if (clamp !== 'all' && clamp !== f.id) continue;
      const d = dims.get(f.id);
      if (d) f.placement = { ...f.placement, ...clampPlacement(f.placement, d.outer, wallSizeFor(project, f)) };
    }
  }

  function refresh(): void {
    const f = selected();
    const d = f ? dims.get(f.id) ?? null : null;
    viewport.update(project, dims);
    if (f && d) closeup.show(f, d); else closeup.clear();
    renderDerived(derivedBox, f, d);
    renderWarnings(warningsBox, d);
    if (d) form?.refresh(d);
    left.querySelectorAll<HTMLElement>('.frame-item').forEach(item => {
      const fr = project.frames.find(x => x.id === item.dataset.id);
      const name = item.querySelector('.frame-item-name');
      const size = item.querySelector('.frame-item-size');
      const fd = fr ? dims.get(fr.id) : undefined;
      if (name && fr) name.textContent = fr.name || 'Untitled';
      if (size && fd) size.textContent = formatSize(fd.outer);
    });
    stageHint.textContent = stageHintText(project);
    syncViews();
    room.sync();
    foreground.sync();
  }

  /** View buttons follow the mode; a new set starts on its default view. */
  function syncViews(): void {
    const c = viewChoices(project);
    if (c.key === viewsKey) return;
    viewsKey = c.key;
    const next = segmented<ViewName>(c.items, v => { viewport.setView(v); next.set(v); });
    next.el.classList.add('stage-views');
    views.el.replaceWith(next.el);
    views = next;
    viewport.setView(c.initial, true);
    next.set(c.initial);
  }

  function openShopSheet(): void {
    const frame = selected();
    if (!frame) { showBanner('Add and select a frame to open its shop sheet.'); return; }
    openShopSheetView({ project, frame, onChange: scheduleSave });
  }

  /** An edit settled: clamp `clamp` (default: the selected frame), redraw, save. */
  function commit(clamp: string | 'all' = project.selectedFrameId ?? 'none'): void {
    recompute(clamp);
    refresh();
    scheduleSave();
  }

  function scheduleSave(): void {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, SAVE_MS);
  }

  function flushSave(): void {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    undo.checkpoint();
    const r = folder.persist(project); // browser copy, then folder; null when nothing changed
    if (r?.ok && (bannerText.textContent === QUOTA_MSG || bannerText.textContent === SAVE_FAIL_MSG)) banner.hidden = true;
    if (!r || r.ok) return;
    showBanner(r.reason === 'quota' ? QUOTA_MSG : SAVE_FAIL_MSG);
  }

  function showBanner(text: string): void {
    bannerText.textContent = text;
    banner.hidden = false;
  }

  /** Switch projects; a damaged project is refused and the current one stays open. */
  function openProject(p: Project): void {
    if (saveTimer !== undefined) flushSave();
    const prev = project;
    if (!isUsableProject(p)) { showBanner("Couldn't open that project; its saved data is damaged."); return; }
    try {
      project = p;
      rebuild();
      rememberLast(p.id);
      undo.reset();
    } catch {
      project = prev;
      rebuild();
      showBanner("Couldn't open that project; its saved data is damaged.");
    }
  }

  // ---------- left panel ----------
  function framesSection(): HTMLElement {
    const list = el('ul', 'frame-list');
    for (const f of project.frames) {
      const item = el('li', `frame-item${f.id === project.selectedFrameId ? ' active' : ''}`);
      item.dataset.id = f.id;
      const pick = button('', () => {
        project.selectedFrameId = f.id;
        rebuildLeft();
        refresh();
        scheduleSave();
      }, 'frame-item-btn');
      pick.append(el('span', 'frame-item-name'), el('span', 'frame-item-size'));
      item.append(pick);
      list.append(item);
    }
    const kids: Node[] = [list];
    const f = selected();
    if (f) {
      const rename = el('input', 'text-input');
      rename.value = f.name;
      rename.setAttribute('aria-label', 'Frame name');
      rename.addEventListener('input', () => { f.name = rename.value; refresh(); scheduleSave(); });
      const row = el('div', 'frame-rename');
      row.append(rename, button('Delete', () => {
        if (!confirm(`Delete “${f.name}”?`)) return;
        project.frames = project.frames.filter(x => x.id !== f.id);
        fixSelection();
        structuralChange();
      }, 'btn btn-quiet btn-danger btn-small'));
      kids.push(row);
    }
    kids.push(button('Add frame', addFrame, 'btn btn-add'));
    return section('Frames', ...kids);
  }

  function addFrame(): void {
    const f = defaultFrame();
    const names = new Set(project.frames.map(x => x.name));
    let n = project.frames.length + 1;
    while (names.has(`Frame ${n}`)) n++;
    f.name = `Frame ${n}`;
    const wall = wallSizeFor(project, f);
    f.placement = { ...f.placement, ...clampPlacement({ x: wall.width / 2, y: 57 }, computeFrame(f).outer, wall) };
    project.frames.push(f);
    project.selectedFrameId = f.id;
    structuralChange();
  }

  /** Frames added or removed: dims first, so the form is built for the right frame. */
  function structuralChange(): void {
    recompute();
    rebuildLeft();
    refresh();
    scheduleSave();
  }

  function wallSection(): HTMLElement {
    const w = project.wall;
    const row = el('div', 'field-row');
    row.append(
      inchField('Width', w.width, n => { w.width = n; commit('all'); }, { commit: 'change', positive: true }),
      inchField('Height', w.height, n => { w.height = n; commit('all'); }, { commit: 'change', positive: true }),
    );
    return section('Wall', row, swatchField('Color', WALL_COLORS, w.color, v => { w.color = v; commit(); }));
  }

  function rebuildLeft(): void {
    left.replaceChildren(framesSection());
    form = null;
    const f = selected();
    const d = f ? dims.get(f.id) : undefined;
    if (f && d) {
      form = renderFrameForm(project, f, d, () => commit(), photos);
      left.append(form.el);
    } else {
      left.append(el('p', 'empty empty-panel', 'No frames yet. Add one to start designing.'));
    }
    if (project.mode !== 'frame') left.append(project.mode === 'room' ? room.panel() : wallSection());
  }

  /** Full rebuild after opening a project or switching modes. */
  function rebuild(): void {
    fixSelection();
    recompute();
    nameInput.value = project.name;
    modes.set(project.mode);
    rebuildLeft();
    refresh();
    scheduleSave();
  }

  window.addEventListener('pagehide', () => { if (saveTimer !== undefined) flushSave(); });
  rememberLast(project.id);
  try {
    rebuild();
  } catch {
    project = newProject('wall');
    rememberLast(project.id);
    rebuild();
    showBanner("Couldn't open the last project; its saved data is damaged. Started a new one.");
  }
  undo.reset();
  void folder.start();
}
