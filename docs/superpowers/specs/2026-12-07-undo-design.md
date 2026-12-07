# Undo / redo — Design

Date: 2026-12-07
Status: Approved 2026-12-07 ("Yes, build it")

## Intent

While designing with a client, the owner tries several changes (placement, size, mat,
moulding) and wants to step back to an earlier state, several steps if needed.

## Goals

- ⌘Z undoes, ⇧⌘Z redoes (Ctrl on other platforms; Ctrl+Y also redoes). Undo and Redo
  buttons in the header, disabled when there is nothing to undo or redo.
- Up to 50 steps.
- One step per settled change: a field edit, a whole drag, a run of typing, adding or
  deleting a frame, a mode switch, a wall setting, a recalibration, a saved foreground
  outline, a shop-sheet setting.
- Not a step: selecting a frame, switching views. Undo brings back the selection that
  was current when that state was left.
- ⌘Z inside a text box (project name, frame name, other free text) is the browser's own
  text undo. Elsewhere, including the inch fields, it is project undo.
- History lasts while the project is open; switching projects or reloading clears it.
- While the calibrator, foreground editor, shop sheet or Projects dialog is open, the app's
  undo keys do nothing (those have their own controls).

## Non-goals

- Persisting history across reloads.
- Undo of project create/delete/import.

## Approaches

- **Whole-project snapshots at save time (chosen).** Every change already ends in the
  debounced save, so a snapshot there covers every kind of edit without touching each
  control. Projects are small JSON; 50 copies are cheap.
- Per-command undo (inverse operations per control). Precise but touches every control
  and misses any new one. Rejected.

## How

- `src/model/history.ts`: a pure stack of snapshots. A checkpoint whose content (ignoring
  `updatedAt` and `selectedFrameId`) matches the current state only refreshes the
  current snapshot; otherwise the previous state is pushed and redo is cleared.
- The app checkpoints when it saves; while the pointer is down on the viewport, the
  checkpoint waits for pointer-up, so a drag with pauses stays one step. Undo first
  flushes any pending edit, then restores the snapshot and rebuilds like opening a
  project.
- Photos and outlines referenced by any snapshot are held: photo prune and replaced-mask
  cleanup skip them for the session.
- Version 0.4.0.
