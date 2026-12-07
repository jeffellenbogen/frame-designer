import { describe, expect, it } from 'vitest';
import { createHistory, snapshotKey } from '../src/model/history';

const s = (name: string, sel: string | null = null, updatedAt = 't0') =>
  JSON.stringify({ name, selectedFrameId: sel, updatedAt });

describe('snapshotKey', () => {
  it('ignores selection and save time', () => {
    expect(snapshotKey(s('a', 'x', 't1'))).toBe(snapshotKey(s('a', 'y', 't2')));
    expect(snapshotKey(s('a'))).not.toBe(snapshotKey(s('b')));
  });
});

describe('createHistory', () => {
  it('undoes and redoes several steps in order', () => {
    const h = createHistory();
    h.reset(s('a'));
    expect(h.canUndo()).toBe(false);
    expect(h.checkpoint(s('b'))).toBe(true);
    expect(h.checkpoint(s('c'))).toBe(true);
    expect(h.undo()).toBe(s('b'));
    expect(h.undo()).toBe(s('a'));
    expect(h.undo()).toBeNull();
    expect(h.canRedo()).toBe(true);
    expect(h.redo()).toBe(s('b'));
    expect(h.redo()).toBe(s('c'));
    expect(h.redo()).toBeNull();
  });

  it('a selection-only change is not a step but is remembered', () => {
    const h = createHistory();
    h.reset(s('a', 'f1'));
    expect(h.checkpoint(s('a', 'f2', 't9'))).toBe(false);
    expect(h.canUndo()).toBe(false);
    h.checkpoint(s('b', 'f2'));
    expect(h.undo()).toBe(s('a', 'f2', 't9'));
  });

  it('a new change after undo clears redo', () => {
    const h = createHistory();
    h.reset(s('a'));
    h.checkpoint(s('b'));
    h.undo();
    h.checkpoint(s('c'));
    expect(h.canRedo()).toBe(false);
    expect(h.undo()).toBe(s('a'));
  });

  it('keeps at most `limit` undo steps, dropping the oldest', () => {
    const h = createHistory(3);
    h.reset(s('0'));
    for (const n of ['1', '2', '3', '4', '5']) h.checkpoint(s(n));
    expect([h.undo(), h.undo(), h.undo(), h.undo()]).toEqual([s('4'), s('3'), s('2'), null]);
  });

  it('reset clears both stacks', () => {
    const h = createHistory();
    h.reset(s('a'));
    h.checkpoint(s('b'));
    h.undo();
    h.reset(s('z'));
    expect(h.canUndo() || h.canRedo()).toBe(false);
  });

  it('states lists every snapshot it could restore', () => {
    const h = createHistory();
    h.reset(s('a'));
    h.checkpoint(s('b'));
    h.checkpoint(s('c'));
    h.undo();
    expect(h.states().sort()).toEqual([s('a'), s('b'), s('c')].sort());
  });
});
