// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Project } from '../src/model/types';
import { isPhotoHeld } from '../src/model/photoStore';
import { createUndoController, undoKey } from '../src/ui/undo';

const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
  ({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });

describe('undoKey', () => {
  it('maps the usual shortcuts', () => {
    expect(undoKey(key('z', { metaKey: true }))).toBe('undo');
    expect(undoKey(key('Z', { metaKey: true, shiftKey: true }))).toBe('redo');
    expect(undoKey(key('z', { ctrlKey: true }))).toBe('undo');
    expect(undoKey(key('y', { ctrlKey: true }))).toBe('redo');
    expect(undoKey(key('z'))).toBeNull();
    expect(undoKey(key('z', { metaKey: true, altKey: true }))).toBeNull();
    expect(undoKey(key('y', { metaKey: true }))).toBeNull();
  });
});

describe('createUndoController', () => {
  let project: Project;
  let host: HTMLElement;
  let saves = 0;
  let live: { dispose(): void }[] = [];
  afterEach(() => { live.forEach(u => u.dispose()); live = []; });
  const mk = () => {
    const u = createUndoController({
      project: () => project,
      flush: () => { saves++; u.checkpoint(); },
      restore: p => { project = p; },
      pointerHost: host,
    });
    live.push(u);
    return u;
  };
  const p = (name: string, extra: Partial<Project> = {}) =>
    ({ name, selectedFrameId: null, updatedAt: 't', room: null, ...extra }) as unknown as Project;
  const press = (k: string, mods: Partial<KeyboardEventInit>, target: EventTarget = document.body) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));

  beforeEach(() => {
    document.body.replaceChildren();
    host = document.createElement('div');
    document.body.append(host);
    saves = 0;
  });

  it('steps back and forward through settled changes with the keyboard', () => {
    project = p('a');
    const u = mk();
    u.reset();
    project = p('b'); u.checkpoint();
    project = p('c'); u.checkpoint();
    press('z', { metaKey: true });
    expect(project.name).toBe('b');
    press('z', { metaKey: true });
    expect(project.name).toBe('a');
    press('z', { metaKey: true, shiftKey: true });
    expect(project.name).toBe('b');
  });

  it('two field edits inside the save delay are two steps', () => {
    project = p('a');
    const u = mk();
    u.reset();
    const field = document.createElement('input');
    document.body.append(field);
    project = p('b'); field.dispatchEvent(new Event('change', { bubbles: true }));
    project = p('c'); field.dispatchEvent(new Event('change', { bubbles: true }));
    u.undo();
    expect(project.name).toBe('b');
  });

  it('a drag is one step even when it pauses', () => {
    project = p('a');
    const u = mk();
    u.reset();
    host.dispatchEvent(new Event('pointerdown'));
    project = p('a1'); u.checkpoint();
    project = p('a2'); u.checkpoint();
    window.dispatchEvent(new Event('pointerup'));
    u.undo();
    expect(project.name).toBe('a');
  });

  it('commits a value still being typed, then undoes it', () => {
    project = p('a');
    const u = mk();
    u.reset();
    const input = document.createElement('input');
    input.className = 'inch-input';
    input.addEventListener('blur', () => { project = p('typed'); });
    document.body.append(input);
    input.focus();
    press('z', { metaKey: true }, input);
    expect(saves).toBe(1);
    expect(project.name).toBe('a');
    expect(u.history.canRedo()).toBe(true);
  });

  it('leaves ⌘Z in a text box and inside open dialogs alone', () => {
    project = p('a');
    const u = mk();
    u.reset();
    project = p('b'); u.checkpoint();
    const text = document.createElement('input');
    text.className = 'text-input';
    document.body.append(text);
    expect(press('z', { metaKey: true }, text)).toBe(true); // not prevented
    expect(project.name).toBe('b');
    const sheet = document.createElement('div');
    sheet.className = 'shop-sheet-overlay';
    document.body.append(sheet);
    press('z', { metaKey: true });
    expect(project.name).toBe('b');
  });

  it('holds photos and outlines that undo could bring back, and disables buttons at the ends', () => {
    const room = (photo: string, mask: string | null) => ({ room: { photo: { key: photo }, mask } }) as Partial<Project>;
    project = p('a', room('photo-old', 'mask-old'));
    const u = mk();
    u.reset();
    const [undoBtn, redoBtn] = u.el.querySelectorAll('button');
    expect(undoBtn.disabled && redoBtn.disabled).toBe(true);
    project = p('a', room('photo-new', null)); u.checkpoint();
    expect(isPhotoHeld('photo-old') && isPhotoHeld('mask-old') && isPhotoHeld('photo-new')).toBe(true);
    expect(undoBtn.disabled).toBe(false);
    u.reset();
    expect(isPhotoHeld('photo-old')).toBe(false);
  });
});
