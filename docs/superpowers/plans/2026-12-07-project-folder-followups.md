# Project folder: open follow-ups

v0.5.1 fixed most of the 0.5.0 list. These minor items are still open. None of them loses work: the browser copy stays the working copy, and nothing is permanently deleted.

## Open
- **Wrong comment after a folder rename.** syncSave.ts has a second `alive()` check after a folder rename that still throws if the connection changed during the photo reads. The comment there says it does nothing in that case. The folder is left renamed with old contents, which is consistent, and the next sync fixes it. Fix: track a `started` flag and skip the second check.
- **The app can open the older of two copies.** If a scan fails while edits are pending, `beforeReopen` makes a second copy, but the app opens the first, older one. The newer edits are safe in the second copy. (folderAnnounce.ts, saveFlow.ts)
- **An edit during the Reconnect permission prompt** makes a conflict copy where a plain write would have done.
- **Change… back to the same folder while a save is running** can skip that project for one sync, or make an unneeded conflict copy.
- **Failed imports and updates are labelled as read failures.** When the browser save is what failed, the notice still says "files couldn't be read".
- **Skipped-project notice repeats.** It shows on every sync while a folder stays unreadable.
- **Repeated conflict copies when the browser store is nearly full.** If saving the conflict copy works but saving the project fails, each later sync makes another conflict copy.
- **Missing artwork is remembered until reload.** A missing art blob stays marked missing until the page reloads. This should be rare, since uploads always use new keys.
- **app.ts has no tests.** It needs WebGL. The wiring in it is one-line calls to `saveFlow` methods, which are tested.
- **Low value:** the one-time restamp from the artwork migration (already happened), orphan blob cleanup, and the folder name after a rename that only changes capitalization.

## Not yet checked in real Chrome
- How "Folder not connected" and Reconnect look, in the header and in the Projects dialog.
- Whether `FileSystemHandle.move()` works on folders. If it doesn't, the app copies the files and then removes the originals.
