# Project Folder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In Chrome/Edge, keep every project and its photos as plain files in one folder the owner picks, synced both ways with the browser's working copy.

**Architecture:** Artwork images first move from data URLs inside projects to the PhotoStore, so every image is a keyed blob. A pure format layer maps a project to a subfolder of files and back. A `ProjectFolder` interface (in-memory fake for tests, File System Access for real) is driven by a sync engine that writes on save and reconciles on load, on opening Projects and on reconnect, using content hashes recorded per project. A small UI layer adds folder controls to Projects, a header status and the app wiring.

**Tech Stack:** TypeScript (strict), Vite, Vitest + jsdom + fake-indexeddb, File System Access API (`showDirectoryPicker`, `FileSystemDirectoryHandle`), `crypto.subtle` SHA-256.

**Spec:** `docs/superpowers/specs/2026-12-07-project-folder-design.md`

## Global Constraints

- Version **0.5.0** in `package.json`, `package-lock.json` (2 places), `src/version.ts`, and the `tests/shopSheet.test.ts` assertion.
- Never permanently delete a file in the owner's folder. Removing or replacing moves it into `Deleted projects/` at the folder root.
- The reserved folder name is exactly `Deleted projects`; scans skip it.
- File names inside a project folder: `project.json`, `room.<ext>`, `outline.png`, `art - <frame name>.<ext>`.
- A previously synced project whose folder is gone is never dropped automatically; it is marked "Missing from folder" with **Put back in folder** and **Remove** (Remove confirms).
- A scan that cannot read the folder changes nothing.
- Change detection is by SHA-256 of file contents (size + lastModified may be used only as a fast path to skip re-hashing an unchanged file).
- Both-changed conflict: the disk version keeps the project; the app version becomes a new project named `<name> (conflict copy <YYYY-MM-DD>)` with a new id.
- Change/Disconnect folder keep every browser copy and clear all sync state.
- Room photos stay byte-identical (they carry GPS EXIF and never leave the Mac except into the chosen folder).
- Safari/Firefox (`showDirectoryPicker` absent): no folder UI; Export/Import unchanged.
- Export stays the single JSON file with embedded photos; old exports (v1, with `imageDataUrl`) still import.
- Header status copy: "Saved to folder", "Saving…", "Folder not connected" with a **Reconnect** button; tooltip is the folder name.
- `src/ui/app.ts` stays under ~400 lines: folder wiring lives in `src/ui/folderControl.ts`.

## Review Focus

1. Permission lapsed or drive gone at scan time → `syncAll` returns `{ ok: false }` and changes no project, sync record or file. (Task 4 test `unreadable folder changes nothing`.)
2. Project names with `/ : * ? " < > |`, leading dots, or only symbols, and two projects with the same name → valid, distinct folder names. (Task 2 test `folder names are safe and distinct`.)
3. Several saves in quick succession while a folder write is still running → writes run one at a time and the folder ends with the last state. (Task 4 test `queued saves end with the last state`.)
4. A 12 MB room photo → the file in the folder is byte-identical to the stored blob. (Task 4 test `room photo is written byte-identical`.)
5. Renaming a project to another project's name → its folder becomes `<name> (2)`, the other folder is untouched. (Task 4 test `rename onto a taken name`.)

---

### Task 1: Artwork images move to the PhotoStore (schema v2)

**Files:**
- Modify: `src/model/types.ts` (FrameSpec.art: replace `imageDataUrl` with `imageKey: string | null`; Project `schemaVersion: 2`)
- Create: `src/model/projectPhotos.ts`
- Modify: `src/model/defaults.ts`, `src/model/store.ts` (load v1 and v2; `readProjectFile` accepts 1 or 2), `src/ui/frameForm.ts`, `src/scene/frameMesh.ts`, `src/ui/projectList.ts` (embed/import art, `referencedPhotoKeys`), `src/ui/undo.ts`, `src/ui/app.ts` (run migration on start)
- Test: `tests/projectPhotos.test.ts`, updates in `tests/store.test.ts`, `tests/frameMesh.test.ts`, `tests/projectList.test.ts`

**Interfaces:**
- Produces:
  - `projectPhotoKeys(p: Project): string[]` — room photo key, mask key, every frame's `art.imageKey`, without nulls or duplicates. Replaces the hand-written key lists in `referencedPhotoKeys`, `undo.ts` `sync()`, `store.save`'s `claimPhotos`, and `embeddedPhotos`.
  - `migrateArtImages(p: Project, photos: PhotoStore): Promise<boolean>` — for each frame whose raw `art.imageDataUrl` is a string: put the decoded blob, set `art.imageKey`, delete `imageDataUrl`; sets `schemaVersion = 2`; returns true when anything changed.
  - `setArtSource(get: (key: string) => Promise<Blob | null>): void` and `getArtTexture(key: string): THREE.Texture` in `frameMesh.ts` — texture cache keyed by photo key; the blob loads asynchronously via an object URL and the texture updates when it arrives.
  - `artImageUrl(key: string): Promise<string | null>` in `frameMesh.ts` for the frame form thumbnail (object URL, cached per key).
- Consumes: `PhotoStore.put/get` (existing).

- [ ] **Step 1: Write failing tests** in `tests/projectPhotos.test.ts`:
  - `projectPhotoKeys lists room, outline and art keys once` — project with room `{photo.key:'r', mask:'m'}` and frames with `imageKey` `'a'`, `'a'`, `null` → `['r','m','a']` (any order, compare sorted).
  - `migrateArtImages moves data URLs into the store` — frame with `imageDataUrl: 'data:image/png;base64,iVBORw0KGgo='` → returns true; `art.imageKey` is a key whose stored blob has type `image/png`; `'imageDataUrl' in f.art` is false; `schemaVersion === 2`.
  - `migrateArtImages leaves a v2 project alone` → returns false, no `put`.
  - In `tests/store.test.ts`: `readProjectFile accepts schemaVersion 1 and 2` and still rejects 3.
- [ ] **Step 2: Run** `npx vitest run tests/projectPhotos.test.ts tests/store.test.ts` — expect FAIL (module missing).
- [ ] **Step 3: Implement** `src/model/projectPhotos.ts` and the type change; move `dataUrlToBlob` from `projectList.ts` into `projectPhotos.ts` and export it. Update every `imageDataUrl` use: `frameForm.ts` stores `await photos.put(dataUrlToBlob(await downscaleImage(picked)))` (new signature `renderFrameForm(project, frame, dims, onChange, photos: PhotoStore)`) and paints the thumbnail from `artImageUrl`; `frameMesh.ts` uses `getArtTexture(spec.art.imageKey)`; `embeddedPhotos` embeds all `projectPhotoKeys`; `importProjectWithPhotos` re-keys art images like the room photo and runs `migrateArtImages` for v1 files. App start: call `setArtSource(k => photos.get(k))`, then migrate every stored project (save each that changed), then open the initial project.
- [ ] **Step 4: Run** `npx vitest run` — all pass (update `tests/frameMesh.test.ts` art test to use a stored key and `setArtSource`).
- [ ] **Step 5: Browser check** at `localhost:5173`: upload an artwork image, reload, the image shows in the thumbnail, the 3D view and the close-up; Export → Import round-trips it.
- [ ] **Step 6: Commit** `feat: artwork images live in the photo store (schema v2)`.

### Task 2: Folder format (pure)

**Files:**
- Create: `src/folder/format.ts`
- Test: `tests/folder/format.test.ts`

**Interfaces:**
- Produces:
  - `DELETED_DIR = 'Deleted projects'`
  - `safeName(name: string): string` — strips `/ \ : * ? " < > |` and control characters, trims spaces and leading dots, collapses whitespace, max 80 chars; empty → `'Untitled'`.
  - `uniqueName(base: string, taken: Set<string>): string` — `base`, else `base (2)`, `base (3)`…; comparison is case-insensitive (macOS); `DELETED_DIR` is always taken.
  - `extFor(type: string): string` — `image/jpeg`→`jpg`, `image/png`→`png`, `image/heic`→`heic`, `image/webp`→`webp`, else `bin`.
  - `interface FolderFiles { room: string | null; outline: string | null; art: Record<string, string> }` (art: frame id → file name)
  - `planFiles(p: Project, types: Record<string, string>): FolderFiles` — `types` maps photo key → MIME type; art names `art - <safeName(frame.name)>.<ext>` made unique within the project.
  - `toFolderJson(p: Project, files: FolderFiles): string` — the project with keys replaced by file names (`room.photo.file`, `room.mask` → outline file name, `art.imageFile`), plus `app`, `appVersion`; pretty-printed.
  - `fromFolderJson(text: string): { project: Project; files: FolderFiles }` — inverse; photo keys left as `''`/`null` for the caller to fill; throws `Error` with a readable message on invalid input (reuse `readProjectFile` validation).

- [ ] **Step 1: Write failing tests:**
  - `folder names are safe and distinct` — `safeName('a/b:c*?')==='abc'`, `safeName('  ..hidden ')==='hidden'`, `safeName('***')==='Untitled'`; `uniqueName('Smith', new Set(['smith']))==='Smith (2)'`; `uniqueName('Deleted projects', new Set())==='Deleted projects (2)'`.
  - `art files are named per frame and unique` — two frames named `Frame 1` with jpeg art → `art - Frame 1.jpg` and `art - Frame 1 (2).jpg`.
  - `toFolderJson and fromFolderJson round-trip` — project with room, mask and one art image; after round-trip the project equals the original except photo keys, and `files` equals the planned files.
  - `fromFolderJson rejects a non-project` — `'{}'` throws.
- [ ] **Step 2: Run** `npx vitest run tests/folder/format.test.ts` — FAIL.
- [ ] **Step 3: Implement** `src/folder/format.ts`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat: project folder file format`.

### Task 3: ProjectFolder access (fake + real) and the saved folder handle

**Files:**
- Create: `src/folder/projectFolder.ts`, `src/folder/handle.ts`, `src/folder/hash.ts`
- Test: `tests/folder/projectFolder.test.ts`, `tests/folder/hash.test.ts`

**Interfaces:**
- Produces (`projectFolder.ts`):
  ```ts
  export interface FileInfo { name: string; size: number; lastModified: number }
  export interface ProjectFolder {
    name: string;
    listDirs(): Promise<string[]>;                       // top-level folders, excluding DELETED_DIR
    listFiles(dir: string): Promise<FileInfo[]>;
    read(dir: string, file: string): Promise<Blob | null>;
    write(dir: string, file: string, data: Blob | string): Promise<void>;   // creates dir
    retire(dir: string, file?: string): Promise<void>;   // move a file, or a whole dir, into DELETED_DIR (unique name there)
    renameDir(from: string, to: string): Promise<void>;  // copy-then-retire when move() is unavailable
  }
  export function memoryFolder(name?: string): ProjectFolder & { failing: boolean };  // failing=true makes every call reject
  export function directoryFolder(handle: FileSystemDirectoryHandle): ProjectFolder;
  ```
- Produces (`handle.ts`): `folderSupported(): boolean`; `pickFolder(): Promise<FileSystemDirectoryHandle | null>` (null on cancel); `savedHandle(): Promise<FileSystemDirectoryHandle | null>`; `saveHandle(h: FileSystemDirectoryHandle | null): Promise<void>` (IndexedDB `frame-designer-folder`); `permission(h, ask: boolean): Promise<'granted' | 'denied' | 'prompt'>` (`ask` calls `requestPermission`, which needs a user gesture).
- Produces (`hash.ts`): `sha256(data: Blob | string): Promise<string>` (hex).

- [ ] **Step 1: Write failing tests** against `memoryFolder()` (the contract the real one must also meet):
  - `write then read returns the same bytes`; `listDirs excludes Deleted projects`;
  - `retire moves a file into Deleted projects and never deletes` — after `retire('A','room.jpg')`, `read('A','room.jpg')` is null and `read('Deleted projects','A room.jpg')` (or the unique name chosen) returns the bytes;
  - `retire a whole folder` — `listDirs()` no longer has `A`; a second retire of another `A` does not overwrite the first;
  - `renameDir moves every file`; `failing makes every call reject`.
  - `sha256('abc')` equals `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** all three files. `directoryFolder` uses `getDirectoryHandle(dir, { create })`, `getFileHandle`, `createWritable()`, `entries()`, and `move()` where it exists. Its correctness is checked in the browser in Task 6.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat: project folder access and saved handle`.

### Task 4: Sync engine

**Files:**
- Create: `src/folder/sync.ts`, `src/folder/syncState.ts`
- Test: `tests/folder/sync.test.ts`

**Interfaces:**
- Consumes: Task 2 format functions, Task 3 `ProjectFolder` and `sha256`, `Store` (`list/load/save/remove`), `PhotoStore`, `projectPhotoKeys`, `claimPhotos`.
- Produces (`syncState.ts`, localStorage key `fd:folder-sync`):
  ```ts
  export interface SyncRecord { dir: string; updatedAt: string; jsonHash: string;
    files: Record<string, { hash: string; key: string; size: number; lastModified: number }>; missing?: boolean }
  export function readSync(): Record<string, SyncRecord>;   // by project id
  export function writeSync(all: Record<string, SyncRecord>): void;
  export function clearSync(): void;
  ```
- Produces (`sync.ts`):
  ```ts
  export interface SyncDeps { folder: ProjectFolder; store: Store; photos: PhotoStore; now?: () => Date }
  export interface SyncReport { ok: boolean; imported: string[]; updated: string[]; written: string[];
    conflicts: string[]; missing: string[] }               // project ids
  export function createFolderSync(deps: SyncDeps): {
    syncAll(): Promise<SyncReport>;                // reconcile per the spec's rules
    save(p: Project): Promise<void>;               // queued; writes project.json + changed photo files, renames dir if the name changed
    remove(id: string): Promise<void>;             // retire the project's dir; drop its record
    putBack(id: string): Promise<void>;            // missing → write it again
    forget(id: string): void;                      // Remove on a missing project: drop record (caller removes the browser copy)
    copyAll(): Promise<number>;                    // first connection: write every browser project; returns count
  };
  ```
- "Disk changed" = the project.json hash or any referenced photo file's hash differs from the record. "App changed" = the browser copy's `updatedAt` differs from the record.
- Rules (from the spec), for each project id:
  - On disk only → read json + files, `photos.put` each file (reuse the recorded key when the hash matches), `store.save`, record.
  - Disk changed, app unchanged → same as above, replacing the browser copy.
  - App changed (`store` `updatedAt` ≠ record `updatedAt`), disk unchanged → `save`.
  - Both changed → keep disk version under the id; app version saved as a new project (new id, name `<name> (conflict copy YYYY-MM-DD)`) and written to its own dir.
  - Record exists, dir gone → `missing: true` (report it); the browser copy stays.
  - No record (never synced) → `save`.
  - Duplicate ids across dirs → the dir equal to the record's `dir` keeps the id; others get a new id written back to their project.json.
  - Any folder error during `syncAll` before changes are applied → `{ ok: false }` and no changes (read everything first, then apply).

- [ ] **Step 1: Write failing tests** with `memoryFolder()`, `createStore` over a fake `Storage`, `createPhotoStore(new IDBFactory())`:
  - `first save writes project.json and photo files`; `room photo is written byte-identical` (12 MB random bytes);
  - `a project added in the folder is imported`; `a folder edit replaces the browser copy`; `an app edit is written`;
  - `both changed keeps both` — after sync, store has the original id with the disk name and a second project named `… (conflict copy 2026-12-07)` (inject `now`);
  - `a deleted folder marks the project missing and keeps it`; `putBack writes it again`;
  - `unreadable folder changes nothing` — `folder.failing = true` → `{ ok: false }`, store and sync records unchanged;
  - `duplicate ids become two projects`;
  - `queued saves end with the last state` — three `save` calls without awaiting → final project.json matches the third;
  - `rename onto a taken name` — two projects, rename B to A's name → B's dir is `A (2)`, A's dir untouched;
  - `remove retires the folder` — dir moved under `Deleted projects`, nothing deleted;
  - `a replaced room photo retires the old file`.
- [ ] **Step 2: Run** `npx vitest run tests/folder/sync.test.ts` — FAIL.
- [ ] **Step 3: Implement** `syncState.ts` and `sync.ts`. Serialize all folder operations through one promise chain. Photos read from the folder are `put` into the PhotoStore before `store.save` (so pruning never sees an unreferenced fresh key; `put` already protects it as unclaimed).
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat: two-way project folder sync`.

### Task 5: Folder controls, status and app wiring

**Files:**
- Create: `src/ui/folderControl.ts`
- Modify: `src/ui/projectList.ts` (folder section and missing-project actions in the dialog; delete/duplicate call into the controller), `src/ui/app.ts` (create the controller; after each successful `flushSave` call `folder.saved(project)`; header status element), `src/styles.css`
- Test: `tests/folderControl.test.ts`

**Interfaces:**
- Consumes: Task 3 `handle.ts`, Task 4 `createFolderSync`.
- Produces:
  ```ts
  export type FolderState = 'unsupported' | 'none' | 'disconnected' | 'saving' | 'saved' | 'error';
  export function createFolderControl(deps: { store: Store; photos: PhotoStore; current: () => Project;
    reopen: (p: Project) => void; notify: (text: string) => void;
    handles?: typeof import('../folder/handle'); }): {
    status: HTMLElement;                 // header element: copy per Global Constraints
    start(): Promise<void>;              // load saved handle; if granted, syncAll (reopen the current project if it changed)
    choose(): Promise<void>;             // pick; on first connection with browser projects, confirm "Copy N projects into this folder?" → copyAll
    reconnect(): Promise<void>;          // requestPermission (button click), then syncAll
    disconnect(): Promise<void>;         // clearSync, forget handle
    saved(p: Project): void;             // queue save when connected
    refresh(): Promise<SyncReport | null>; // Projects dialog opening
    removed(id: string): void; missing(id: string): boolean; putBack(id: string): Promise<void>; forget(id: string): void;
    state(): FolderState; folderName(): string | null;
  };
  ```
- Projects dialog: when `folderSupported()`, a "Folder" row: none → **Choose folder…** with one line "Keep projects and photos as files in a folder you choose."; connected → folder name, **Change…**, **Disconnect**. Missing projects show "Missing from folder" with **Put back in folder** and **Remove** (confirm "Remove “<name>” from this browser too?").
- Conflicts and imports from a sync show once via `notify`, e.g. "Kept both versions of “Smith dining room”: your changes are in “Smith dining room (conflict copy 2026-12-07)”."

- [ ] **Step 1: Write failing tests** with a fake `handles` module and `memoryFolder`: `unsupported browser shows no folder UI and no status`; `start with a granted handle syncs and reports saved`; `start with a prompt handle reports disconnected and Reconnect syncs after permission`; `choose offers to copy browser projects once`; `disconnect keeps browser projects`; `saved() while disconnected does nothing and does not throw`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**, then wire into `app.ts` and `projectList.ts`.
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc --noEmit -p .` — PASS.
- [ ] **Step 5: Commit** `feat: folder controls, status and wiring`.

### Task 6: Version 0.5.0 and real-folder check

**Files:**
- Modify: version locations (Global Constraints)

- [ ] **Step 1:** Bump to 0.5.0 everywhere; `npx vitest run` passes; `npm run build` succeeds.
- [ ] **Step 2: Browser check (Chrome, `localhost:5173`, a scratch folder in the scratchpad, not the owner's real folder):** choose folder → copy offer → files appear with the spec's names; edit a frame → project.json updates; rename project → folder renames; delete → folder moves under `Deleted projects`; edit project.json name by hand and reopen Projects → change appears; delete a project folder in Finder → "Missing from folder", Put back restores it; reload → status reconnects or shows Reconnect.
- [ ] **Step 3: Commit** `chore: v0.5.0`.
