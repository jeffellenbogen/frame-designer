# Project folder — Design

Date: 2026-12-07
Status: Draft for owner approval

## Intent

The owner wants every project, its room photo, its foreground outline and its artwork
images kept together in one folder on their Mac that they can see in Finder, back up,
and (optionally) keep in iCloud Drive. Today projects live only inside the browser, and
Export drops a single JSON file into Downloads. The app now runs from GitHub Pages
(https://jeffellenbogen.github.io/frame-designer/), usually as an installed Chrome app.

## Goals

- **Choose a folder once.** In Chrome/Edge the owner picks a folder (suggested name
  "Frame Designer"). The app remembers it across sessions.
- **The folder is the home.** Each project is a subfolder of plain files:
  ```
  Frame Designer/
    Smith dining room/
      project.json
      room.jpg            (the room photo, original bytes)
      outline.png         (the foreground mask)
      art - Frame 1.jpg   (one per frame with an artwork image)
  ```
- **Saves land in the folder as you work**, a moment after the browser save (same
  debounce), with no extra clicks.
- **Projects lists the folder.** A project folder added from Finder (copied from another
  computer, restored from backup) shows up the next time Projects opens or the app loads.
- **Keeps working when the folder can't be reached** (permission needs renewing, drive
  unplugged, iCloud offline): the browser copy stays the working copy, a header status
  says "Folder not connected", and **Reconnect folder** catches the folder up.
- **First connection:** offer to copy the projects already in this browser into the folder.
- **Header status** next to the version: "Saved to folder", "Saving…", "Folder not
  connected — Reconnect". Tooltip shows the folder name.
- Deleting a project in the app moves its subfolder into `Frame Designer/Deleted projects/`
  (the API cannot use the macOS Trash, and permanent deletion of the owner's files is not
  acceptable). The owner empties it in Finder.
- Renaming a project renames its subfolder.
- Export and Import of single project files keep working as today (for sharing and for
  Safari/Firefox).

## Non-goals

- Safari and Firefox folder support (they lack the File System Access API). They keep
  today's behavior: browser storage plus Export/Import.
- Real-time sync between two computers editing at the same moment.
- Watching the folder for changes while the app is open (it re-reads on load and when
  Projects opens).
- Editing project.json by hand (it's readable, but not a supported way to edit).

## Anti-goals

- **Losing or overwriting the owner's work.** No silent overwrite of a project that
  changed on disk since the app last read it; no permanent deletes of folder files.
- **Photos leaving the Mac.** Files go only to the folder the owner chose. (If they choose
  an iCloud folder, that is their choice; the app says nothing to Apple itself.)
- **The app breaking when the folder is unavailable.**

## Constraints

- File System Access API: `showDirectoryPicker`, `FileSystemDirectoryHandle` stored in
  IndexedDB, `queryPermission`/`requestPermission({ mode: 'readwrite' })`.
  `requestPermission` needs a user gesture, so reconnecting is a button, not automatic.
  Chrome can keep the permission across visits for installed apps ("Allow on every visit").
- Room photos carry GPS EXIF. They stay byte-identical in the owner's folder (their own
  files), and are still never uploaded anywhere.
- Artwork images are currently `art.imageDataUrl` inside the project JSON in localStorage,
  which eats the ~5 MB quota. They move to the PhotoStore (IndexedDB) with a key, like room
  photos, as part of this work (schema migration on load).
- The browser copy (localStorage + PhotoStore) remains, so undo, auto-save and the rest of
  the app are unchanged.

## Approaches

- **A. Folder is the home, browser keeps a working copy (chosen by owner).** Real files in
  one place; Projects reads the folder; offline-safe.
- B. Folder as a write-only backup copy. Simpler, but the folder isn't "one place".
- C. Better Export only (save dialog). Smallest; still manual and one file per project.

## How it works

- **ProjectFolder module** behind an interface (list, read, write, rename, move-to-deleted),
  so tests use an in-memory fake. The real one wraps the directory handle.
- **project.json** = the project as today, but with file references instead of keys or data
  URLs (`room.photo.file: "room.jpg"`, `room.mask: "outline.png"`,
  `art.imageFile: "art - Frame 1.jpg"`), plus `id`, `updatedAt` and the app version.
  In the browser copy, keys stay as today.
- **Sync state per project** (in localStorage): the subfolder name, and the `updatedAt` and
  file lastModified the app last wrote or read. Used to tell "changed in the app" from
  "changed on disk".
- **On load / opening Projects / reconnect:** scan subfolders that contain project.json.
  - On disk only → import into the browser copy.
  - Both, disk changed since last sync, app unchanged → take the disk version.
  - Both, app changed since last sync, disk unchanged → write the app version.
  - **Both changed** → keep both: the disk version stays, the app version is written as
    "<name> (conflict copy <date>)". Shown once in a message.
  - Previously synced but its subfolder is gone → **never dropped automatically.** It stays
    in Projects marked "Missing from folder", with **Put back in folder** and **Remove**
    (Remove asks first). A scan that can't read the folder changes nothing.
  - Never synced (made while disconnected) → written to the folder.
- **On save** (after the existing browser save): write project.json, then any photo files
  that changed (by key), then record sync state. A failed write sets "Folder not connected"
  and retries on reconnect; the browser save already succeeded.
- **Folder names:** the project name made safe for files; " (2)" etc. if taken. A rename
  renames the subfolder (move if supported, else copy-then-delete-old).
- **Photo files:** room photo written once per photo key with its original extension;
  outline as PNG; artwork as its original type. Replaced files are overwritten; files the
  project no longer uses are moved to `Deleted projects/<name> files/`.

## Settled after builder review (designer's calls)

- **Identity** is the `id` in project.json. If two subfolders share an id (a Finder copy),
  the one whose folder name matches the recorded sync state keeps it; the others get a new
  id written back to their project.json and become separate projects. A folder renamed in
  Finder is matched by id and the new folder name is recorded.
- **Change detection** uses content, not timestamps: the app records a SHA-256 of
  project.json and of each photo file it last wrote or read. A hand-replaced room.jpg,
  outline.png or artwork file counts as a disk change, like an edited project.json.
- **Change / Disconnect folder** keep every browser copy and clear all sync state. A new
  folder starts with the first-connection offer.
- **Formats.** The browser copy moves to `schemaVersion: 2` with `art.imageKey` (PhotoStore)
  instead of `art.imageDataUrl`; v1 projects migrate on load. Old export files (embedded
  data URLs) still import. Export stays the single-file format with embedded photos.
  Artwork files are the image the app already stores (downscaled on upload); the art
  texture loads from the PhotoStore asynchronously, like room photos.
- **Artwork file names** come from the frame name ("art - Frame 1.jpg"), with " (2)" for
  duplicates, and are renamed when the frame is renamed.
- **Reserved name:** the scan skips `Deleted projects/`; a project with that name gets a
  " (2)" folder.

## Left to the builder

- Exact header status wording and placement within the existing header.
- Where in the Projects dialog the folder controls sit (Choose, Change, Disconnect).
- Debounce and batching details for folder writes.
- How the art-image migration is staged (on load vs. on first save).
- Ordering of PhotoStore writes, pruning and undo holds when opening projects from disk
  (disk photos must be stored and held before the project is saved to the browser).

## Version

0.5.0 (minor bump: a meaningful new feature). Confirm at approval.
