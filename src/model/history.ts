/** How many undo steps a project keeps. */
export const HISTORY_LIMIT = 50;

/** A snapshot's content for comparison: save time and frame selection don't make a step. */
export function snapshotKey(state: string): string {
  const { updatedAt: _u, selectedFrameId: _s, ...rest } = JSON.parse(state) as Record<string, unknown>;
  return JSON.stringify(rest);
}

export interface History {
  /** Start over from `state` (a project was opened). */
  reset(state: string): void;
  /** Record the settled state; returns true when it became a new undo step. */
  checkpoint(state: string): boolean;
  undo(): string | null;
  redo(): string | null;
  canUndo(): boolean;
  canRedo(): boolean;
  /** Every snapshot undo or redo could bring back, plus the current one. */
  states(): string[];
}

interface Entry { state: string; key: string }

/** Snapshot undo/redo stacks over serialized projects. */
export function createHistory(limit = HISTORY_LIMIT): History {
  let past: Entry[] = [];
  let future: Entry[] = [];
  let current: Entry | null = null;
  const entry = (state: string): Entry => ({ state, key: snapshotKey(state) });

  return {
    reset(state) {
      past = [];
      future = [];
      current = entry(state);
    },
    checkpoint(state) {
      const next = entry(state);
      if (!current || current.key === next.key) { current = next; return false; }
      past.push(current);
      if (past.length > limit) past.shift();
      future = [];
      current = next;
      return true;
    },
    undo() {
      const prev = past.pop();
      if (!prev || !current) return null;
      future.push(current);
      current = prev;
      return prev.state;
    },
    redo() {
      const next = future.pop();
      if (!next || !current) return null;
      past.push(current);
      current = next;
      return next.state;
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    states: () => [...past, ...future, ...(current ? [current] : [])].map(e => e.state),
  };
}
