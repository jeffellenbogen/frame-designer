import type { Project } from '../model/types';
import type { createStore } from '../model/store';
import type { SyncReport } from '../folder/sync';
import { conflictName } from '../folder/syncPlan';
import { importedNotice, q, skippedNotice } from './folderNotices';

/** One running scan: its connection, and the conflict copies keepAsCopy made meanwhile (by the project they were kept for). */
export interface Scan { g: number; copies: Map<string, Project> }

export interface AnnouncerDeps {
  store: ReturnType<typeof createStore>;
  current: () => Project;
  reopen: (p: Project) => void;
  notify: (text: string) => void;
  /** Saves the open project's pending or failed edits; false when the browser save failed. */
  flush: () => boolean;
}

/**
 * What the owner hears after a sync, and whether the open project is reopened: notices raised during a
 * scan, the scan's conflict copies, and the project whose edits couldn't be kept (held).
 */
export function createAnnouncer(deps: AnnouncerDeps) {
  const { store } = deps;
  /** Notices raised while a scan runs; shown together when it ends. */
  const notes: string[] = [];
  let scan: Scan | null = null;
  /** The project whose edits couldn't be kept as a conflict copy: don't replace them with the folder version. */
  let held: string | null = null;

  /** True when the open project is the held one; a different open project clears the hold. */
  function isHeld(open: Project): boolean {
    if (held !== null && held !== open.id) held = null;
    return held !== null;
  }

  /** A scan of an old connection, or one that failed, ended without announce: switch to a copy made of the open project's edits. */
  function openStaleCopy(mine: Scan): void {
    const c = mine.copies.get(deps.current().id);
    if (c) deps.reopen(c);
  }

  return {
    note(text: string): void {
      if (scan) notes.push(text);
      else deps.notify(text);
    },
    begin(g: number): Scan {
      scan = { g, copies: new Map() };
      return scan;
    },
    /** The scan ended; a newer connection's scan may have started meanwhile, and then it owns the notes. */
    end(mine: Scan): void {
      if (scan !== mine) return;
      scan = null;
      if (notes.length) deps.notify(notes.splice(0).join(' '));
    },
    openStaleCopy,
    hold(id: string): void { held = id; },
    release(id: string): void { if (held === id) held = null; },
    clear(): void { held = null; },
    /** keepAsCopy kept `copy` of `p`: the current connection's scan reopens `p` when it ends; otherwise open the copy now. */
    copied(p: Project, copy: Project, gen: number): void {
      if (scan?.g === gen) scan.copies.set(p.id, copy);
      else deps.reopen(copy);
    },
    /** Tells the owner once about imports, conflicts and skips; reopens the open project if the folder changed it. */
    announce(r: SyncReport, before: Map<string, string>, mine: Scan): void {
      const name = (id: string) => store.list().find((s) => s.id === id)?.name ?? '';
      const lines: string[] = [];
      const added = importedNotice(r.imported.map(name));
      if (added) lines.push(added);
      for (const id of r.conflicts) {
        const was = before.get(id) ?? name(id);
        const made = r.conflictCopies.find((c) => c.of === id);
        const copy = (made && store.list().find((s) => s.id === made.copy)?.name) || conflictName(was, new Date());
        lines.push(`Kept both versions of ${q(was)}: your changes are in ${q(copy)}.`);
      }
      const skipped = skippedNotice(r.skipped);
      if (skipped) lines.push(skipped);
      const open = deps.current();
      const changed = [...r.imported, ...r.updated, ...r.conflicts].includes(open.id);
      // A pending or failed save runs persist's stamp check now, keeping edits made during the scan as a
      // conflict copy. If even that fails, the edits are only in memory: hold them.
      if (changed && !deps.flush()) held = open.id;
      const hold = isHeld(open);
      if (changed && hold) {
        lines.push(`Couldn't keep your changes to ${q(open.name)} as a copy, so the folder's newer version wasn't opened. Export the project to keep your changes.`);
      }
      lines.unshift(...notes.splice(0));
      if (lines.length) deps.notify(lines.join(' '));
      // Reopen when the scan changed the open project, or a copy of its edits was made during the scan.
      const p = (changed || mine.copies.has(open.id)) && !hold ? store.load(open.id) : null;
      if (p) deps.reopen(p);
    },
  };
}
