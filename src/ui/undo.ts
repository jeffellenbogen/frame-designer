import type { Project } from '../model/types';
import { createHistory, type History } from '../model/history';
import { holdPhotos } from '../model/photoStore';
import { button, el } from './fields';

/** Text boxes keep the browser's own text undo. */
const NATIVE_UNDO = 'input.text-input, input.project-name-input, textarea';
/** While one of these is open, it owns the keyboard; project undo waits. */
const MODAL = '.calibrator-overlay, .mask-editor-overlay, .shop-sheet-overlay, dialog[open]';

export type UndoKey = 'undo' | 'redo' | null;

/** Which history action a keydown asks for: ⌘Z / Ctrl+Z undo; ⇧⌘Z, Ctrl+Shift+Z or Ctrl+Y redo. */
export function undoKey(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>): UndoKey {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (k === 'y' && e.ctrlKey && !e.metaKey) return 'redo';
  return null;
}

export interface UndoDeps {
  project: () => Project;
  /** Save any pending edit now (which checkpoints it). */
  flush: () => void;
  /** Show and save `p` in place of the open project. */
  restore: (p: Project) => void;
  /** Pointer presses here (the viewport) delay the checkpoint until release: one drag, one step. */
  pointerHost: HTMLElement;
}

export interface UndoController {
  /** Undo and Redo buttons for the header. */
  el: HTMLElement;
  /** A project was opened: its history starts now. */
  reset(): void;
  /** The project settled (it was just saved). */
  checkpoint(): void;
  undo(): void;
  redo(): void;
  history: History;
  /** Remove the keyboard and pointer listeners. */
  dispose(): void;
}

/** Project-level undo/redo: snapshots on save, keyboard shortcuts, header buttons. */
export function createUndoController(deps: UndoDeps): UndoController {
  const history = createHistory();
  let pressed = false;
  let pending = false;

  const undoBtn = button('Undo', () => step('undo'), 'btn btn-quiet btn-small');
  const redoBtn = button('Redo', () => step('redo'), 'btn btn-quiet btn-small');
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  undoBtn.title = mac ? 'Undo (⌘Z)' : 'Undo (Ctrl+Z)';
  redoBtn.title = mac ? 'Redo (⇧⌘Z)' : 'Redo (Ctrl+Shift+Z)';
  const box = el('div', 'undo-buttons');
  box.append(undoBtn, redoBtn);

  function sync(): void {
    undoBtn.disabled = !history.canUndo();
    redoBtn.disabled = !history.canRedo();
    const keys = new Set<string>();
    for (const s of history.states()) {
      const room = (JSON.parse(s) as Project).room;
      if (room?.photo.key) keys.add(room.photo.key);
      if (room?.mask) keys.add(room.mask);
    }
    holdPhotos(keys);
  }

  function checkpoint(): void {
    if (pressed) { pending = true; return; }
    pending = false;
    history.checkpoint(JSON.stringify(deps.project()));
    sync();
  }

  function step(dir: 'undo' | 'redo'): void {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.matches('input, select')) active.blur(); // commits typed values
    pressed = false;
    deps.flush();
    if (pending) checkpoint();
    const s = dir === 'undo' ? history.undo() : history.redo();
    if (s) deps.restore(JSON.parse(s) as Project);
    sync();
  }

  const onDown = (): void => { pressed = true; };
  const onUp = (): void => {
    if (!pressed) return;
    pressed = false;
    if (pending) checkpoint();
  };
  const onKey = (e: KeyboardEvent): void => {
    const k = undoKey(e);
    if (!k) return;
    if (document.querySelector(MODAL)) return;
    if (e.target instanceof Element && e.target.matches(NATIVE_UNDO)) return;
    e.preventDefault();
    step(k);
  };
  // A finished field edit or a click is a step of its own, even inside the save delay.
  const onSettle = (): void => checkpoint();
  deps.pointerHost.addEventListener('pointerdown', onDown);
  window.addEventListener('pointerup', onUp);
  document.addEventListener('keydown', onKey);
  document.addEventListener('change', onSettle);
  document.addEventListener('click', onSettle);

  return {
    el: box,
    reset() { history.reset(JSON.stringify(deps.project())); pending = false; sync(); },
    checkpoint,
    undo: () => step('undo'),
    redo: () => step('redo'),
    history,
    dispose() {
      deps.pointerHost.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('change', onSettle);
      document.removeEventListener('click', onSettle);
    },
  };
}
