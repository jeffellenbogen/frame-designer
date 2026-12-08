# Project folder: follow-ups for 0.5.x

These are the minor issues the reviews found in the v0.5.0 project folder work that are still open. None of them loses work. In each case the browser copy stays the working copy, or the file ends up in `Deleted projects/`.

## Worth doing first
- **One bad project stops sync for all of them.** If a referenced photo can't be read, or a write fails every time, every scan returns not-ok and the header shows "Folder not connected", which Reconnect can't clear. Catch errors per project in `readPlan` and in the apply loop, skip that project, and report it. (sync.ts)
- **A conflict copy with no reopen leaves a stale stamp.** This happens after a failed copy recovers, or when Change… or Disconnect is clicked mid-scan. Every later edit then makes another "(conflict copy)". Fix: after `keepAsCopy` succeeds without a reopen, switch the app to the copy (`reopen(copy)`). (folderControl.ts)
- **The Projects dialog has no Reconnect button.** When the folder is disconnected or in error, the dialog row should show "Not connected" with a Reconnect button. The header's Reconnect can't be clicked while the dialog is open. (projectList.ts)
- **Change… or Disconnect during a running job.** The old sync engine keeps writing to the old folder and records state after `clearSync()`. Give `SyncDeps` an `alive()` check before each write and each `setRecord`. (sync.ts, folderControl.ts)

## Smaller
- Changing only the selected frame restamps the project and rewrites project.json. Clicking around in the same project on two Macs can make a false conflict copy.
- The `held` flag is global, not per project id.
- `putBack` never rejects, so its failure message never shows.
- The conflict-copy name lookup matches on a name prefix, so it can name the wrong copy.
- Projects that can never sync because a referenced photo is unreadable aren't reported.
- If `setRecord` fails after a write (localStorage full), every scan makes another conflict copy.
- A failed first write leaves an empty project folder, and `uniqueName` then skips that name.
- Switching projects while the open project's browser save is failing drops its edits. This was there before 0.5.0.
- The art-image migration restamps each project once, which can cause one conflict for a project that also changed on disk.
- A missing art blob renders blank, and the thumbnail still shows that an image is set.
- Import clears a missing art image without telling the owner.
- Import handles a failed photo store differently for each image: a room photo is dropped, but artwork aborts the import.
- A partial migration leaves an orphan blob, which is pruned the next session.
- Test gaps:
  - A both-changed project deleted from the browser mid-scan.
  - A browser copy that appears mid-scan during an import.
  - The `directoryFolder` error paths.
  - `memoryFolder` accepts nested paths that the real folder can't.
- A case-only folder rename keeps the old casing.

## Not yet checked in real Chrome
- The macOS folder picker.
- "Allow on every visit" permission for the installed app.
- How "Folder not connected" and Reconnect look.
- Whether `FileSystemHandle.move()` works on folders. Copy-then-remove is the fallback.
