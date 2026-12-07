# Foreground Detection + Cross-Corner Drag Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the room photo view, frames sit behind foreground objects (table, chairs, chandelier) using an automatically detected and hand-correctable occlusion mask, and a frame can be dragged across the corner from one wall to the other.

**Architecture:**
- A browser depth model (Depth Anything V2 small via transformers.js, in a Web Worker) turns the room photo into a relative depth map once per photo.
- A pure module fits that relative depth to the calibrated wall depth and marks wall pixels that are noticeably closer than the wall.
- The mask is a grayscale PNG kept in the existing photo store and referenced from `RoomSetup.mask`. The viewport draws the photo again, through the mask, over the frames in the photo view.
- A modal brush editor adds or erases mask by hand.
- Cross-corner drag is a pure ray-to-wall picker plus a `wall` field on `onMove`.

**Tech Stack:** Vite 8, TypeScript (strict), Three.js 0.187, Vitest + jsdom, `fake-indexeddb`; new runtime dependency `@huggingface/transformers` (^4.3.2), loaded only by the worker.

**Spec:** `docs/superpowers/specs/2026-12-06-frame-visualizer-design.md`. This plan implements the "Foreground detection" section, plus the owner's 2026-12-06 request to drag frames across the corner.

## Global Constraints

- Inches everywhere; 1 Three.js unit = 1". The room world frame comes from `src/calc/roomGeometry.ts` only:
  - the right wall is z=0, x∈[0,rightWidth];
  - the left wall is x=0, `wallToWorld('left',x,y)` = (0,y,leftWidth−x);
  - y is up.
- Spec, verbatim:
  - "Run a monocular depth model in the browser (Depth Anything small, via transformers.js) once per photo."
  - "Fit its relative depth to the calibrated wall depth on clearly-wall pixels. Pixels noticeably closer than the wall become the occlusion mask."
  - "In the photo view, the mask is composited over the frames, so frames sit behind the table, chairs and chandelier."
  - "An add/erase brush fixes mistakes at edges such as chair legs and chandelier rods."
  - "The model (tens of MB) downloads from the Hugging Face CDN on first use and is cached. If the download fails, everything else still works: frames draw on top, and the brush works by hand."
- Spec Data: a project holds "an optional room photo with calibration and occlusion mask". Export/import carries the mask.
- Anti-goal: "Room-photo setup so fiddly it can't be done in a few minutes beside a client." Detection runs on its own with no button press needed.
- Non-goal: phones. Desktop Chrome, Safari and Firefox are the targets.
- Privacy:
  - Client photos never leave the browser. The model runs locally and only model files are downloaded.
  - Never commit photos, `photos/`, `projects/` or `.superpowers/`.
- Versioning: every shipped change bumps the version in `package.json`, `package-lock.json` (2 places) and `src/version.ts`. This plan ships as **0.3.0**, pending the owner's OK.
- `src/ui/app.ts` stays at or under about 372 lines; new orchestration goes in new modules.
- No UI framework. Use the `el`, `button`, `section` and `segmented` helpers in `src/ui/fields.ts`.

## Review Focus

1. **Replacing the room photo** after a mask exists must drop the old mask. Otherwise the old furniture is painted over the new room. Test in Task 2.
2. **A model download that fails or is offline** must show a plain message and no unhandled rejection. Frames draw on top and the brush still opens on an empty mask. Test in Task 6.
3. **Switching projects while detection runs** must not attach the mask to the wrong project; it is dropped. Test in Task 6.
4. **A project saved by v0.2.0** (no `mask` field), or an exported file without the mask image, loads with `mask: null` and works. Test in Task 2.
5. **Dragging a frame wider than the target wall across the corner** keeps it clamped on that wall. It doesn't vanish or end up off-wall. Test in Task 1.

## File map

| File | Responsibility |
|---|---|
| `src/calc/roomGeometry.ts` (modify) | `pickDragWall`: which wall a pointer ray hits |
| `src/scene/viewport.ts` (modify) | cross-wall drag; `setForeground` overlay pass in the photo view |
| `src/model/types.ts`, `src/model/room.ts` (modify) | `RoomSetup.mask` |
| `src/calc/mask.ts` (create) | `MaskImage`, its size, RGBA conversion, brush stamping |
| `src/calc/foreground.ts` (create) | fit depth → wall depth, build mask |
| `src/depth/depthWorker.ts`, `src/depth/depthModel.ts` (create) | model download and inference in a worker; progress |
| `src/ui/foreground.ts` (create) | per-project controller: auto-detect, load/save mask, status |
| `src/ui/maskEditor.ts` (create) | modal add/erase brush editor |
| `src/ui/roomPanel.ts`, `src/ui/projectList.ts`, `src/ui/app.ts` (modify) | wiring, status line, export/prune of mask keys |

---

### Task 1: Cross-corner drag

**Files:**
- Modify: `src/calc/roomGeometry.ts`, `src/scene/viewport.ts` (`onMove` type, `drag` state, `onDown`, `onPointerMove`), `src/ui/app.ts` (`viewport.onMove`)
- Test: `tests/calc/roomGeometry.test.ts`

**Interfaces:**
- Produces:
  - `pickDragWall(origin: Vec3, dir: Vec3, room: RoomDims, allowed: RoomWall[]): { wall: RoomWall; x: number; y: number } | null`. It returns the nearest hit (smallest positive ray t) on an allowed wall plane whose wall-x lies in [0, width] (1e-6 tolerance). y is not limited. Returns null when nothing qualifies.
  - `Viewport.onMove: (frameId: string, p: { x: number; y: number; wall?: 'left' | 'right' }) => void`.

- [ ] **Step 1: Write the failing tests** with `room = { wallHeight: 96, leftWidth: 144, rightWidth: 94 }` and `cam = [60, 50, 60]`:
  - `pickDragWall(cam, dirTo([0,50,30]), room, ['left','right'])` → `{ wall: 'left', x: 114, y: 50 }` (toBeCloseTo).
  - `dirTo([30,40,0])` → `{ wall: 'right', x: 30, y: 40 }`.
  - With `allowed: ['right']` and `dirTo([0,50,30])`, the ray hits the right plane only at negative x. Expect `null`.
  - A ray pointing away from both walls (`dir = [1,0,1]`) gives `null`.
  - A ray toward `[200,50,0]` (past the right wall's 94" end) with both walls allowed gives `null`.
- [ ] **Step 2:** Run `npx vitest run tests/calc/roomGeometry.test.ts`. Expect FAIL (`pickDragWall` is not exported).
- [ ] **Step 3: Implement `pickDragWall`**, then the viewport drag:
  - The drag state stores a wall-space offset `{ dx, dy }` (frame centre minus the hit point, in wall inches) and the current wall, instead of a world offset and plane, when `this.rs` is set.
  - Allowed walls: `['left','right']` in the photo, corner and orbit views. In the `left` or `right` view, only that wall.
  - On each move: `pickDragWall(ray.origin, ray.direction, room, allowed)`.
    - On null, do nothing.
    - On a hit on a different wall than the current one, set `dx = 0`, keep `dy`, and switch the current wall.
    - Then call `onMove(id, { ...clampPlacement({ x: hit.x + dx, y: hit.y + dy }, e.dims.outer, wallSize(wall, room)), wall })`.
  - Plain-wall drag is unchanged.
  - In `app.ts`, set `f.placement.wall = p.wall` when it is given.
- [ ] **Step 4:** Add a test for review focus 5: `clampPlacement` on a 120"-wide frame against `wallSize('right', room)` (94") gives `x = 47`. Run `npx vitest run`. Expect all PASS.
- [ ] **Step 5: Manual check.** In `npm run dev` with a calibrated room, drag a frame in the Photo view from the right wall past the corner. It jumps onto the left wall and keeps following the pointer, and the Wall select in Placement now reads Left. Reloading keeps it there.
- [ ] **Step 6: Commit** `feat: drag frames across the room corner`.

### Task 2: Mask data, storage and export

**Files:**
- Modify: `src/model/types.ts`, `src/model/room.ts` (`defaultRoom`, `sanitizeRoom`), `src/ui/roomPanel.ts` (`usePhoto`), `src/ui/projectList.ts` (`embeddedPhotos`, `referencedPhotoKeys`)
- Create: `src/calc/mask.ts`
- Test: `tests/model/room.test.ts`, `tests/calc/mask.test.ts`, `tests/ui/projectList.test.ts`

**Interfaces:**
- Produces:
  - `RoomSetup.mask: string | null`: a photo-store key of a grayscale PNG the size of `maskSize(room.photo)`.
  - In `src/calc/mask.ts`:
    - `interface MaskImage { width: number; height: number; data: Uint8Array }`, one byte per pixel, 0 = clear, 255 = foreground.
    - `MASK_LONG_EDGE = 1280`.
    - `maskSize(photo: { width: number; height: number }): { width: number; height: number }` scales the long edge to `min(1280, long edge)`, rounded, keeping the aspect.
    - `emptyMask(size): MaskImage`.
    - `maskToRGBA(m: MaskImage): RGBAImage` gives a gray value plus alpha 255.
    - `rgbaToMask(img: RGBAImage): MaskImage` reads the red channel, thresholded at 128.
    - `stampBrush(m: MaskImage, cx: number, cy: number, radius: number, value: 0 | 255): void` fills a disc in mask pixels.

- [ ] **Step 1: Write the failing tests:**
  - `maskSize({width:2560,height:1920})` = `{width:1280,height:960}`; `maskSize({width:800,height:600})` = `{width:800,height:600}`.
  - `rgbaToMask(maskToRGBA(m))` round-trips a mask with a stamped disc.
  - `stampBrush(emptyMask({width:20,height:20}),10,10,3,255)` sets (10,10) and (12,10), leaves (14,10) clear, and clamps at the edges without throwing at (0,0).
  - `sanitizeRoom` on a v0.2.0 room object (no `mask` key) gives `mask: null`. A string is kept; a number gives `null`.
  - `defaultRoom(...)` has `mask: null`.
  - Review focus 1: `usePhoto` on a project whose room has `mask: 'm1'` leaves `room.mask === null`. Drive it through the controller with a fake photo store, as the existing room-controller tests do.
  - `referencedPhotoKeys` includes both the photo key and the mask key. `embeddedPhotos` returns both data URLs when both blobs exist. When the mask blob is missing, it returns only the photo.
  - Review focus 4: importing a file whose room has `mask: 'm1'` but whose `photos` lacks `m1` loads with `mask: null`.
- [ ] **Step 2:** Run `npx vitest run`. Expect the new tests to FAIL.
- [ ] **Step 3: Implement.**
  - `usePhoto` sets `mask: null` alongside `lines: {}`.
  - `importProjectWithPhotos` stores each embedded image under its key as now. If the mask's image is missing, it sets `room.mask = null`.
- [ ] **Step 4:** Run `npx vitest run`. Expect all PASS. Run `npx tsc --noEmit`. Expect clean.
- [ ] **Step 5: Commit** `feat: store an occlusion mask with the room photo`.

### Task 3: Fit depth to the walls and build the mask

**Files:**
- Create: `src/calc/foreground.ts`
- Test: `tests/calc/foreground.test.ts` (uses `tests/helpers/roomCamera.ts`: `lookCamera`, `TRUTH_ROOM`)

**Interfaces:**
- Consumes:
  - `RoomCamera`, `pixelToWall`, `projectPoint` from `src/calc/calibration.ts`.
  - `wallToWorld` and `wallSize` from roomGeometry.
  - `MaskImage` and `maskSize` from Task 2.
- Produces:
  - `interface DepthMap { width: number; height: number; data: Float32Array }`. It is relative inverse depth, where larger means closer, as Depth Anything outputs. It covers the whole photo at its own resolution.
  - `FOREGROUND_MARGIN = 6` inches.
  - `fitForeground(depth: DepthMap, cam: RoomCamera, room: RoomDims, photo: { width: number; height: number }, margin = FOREGROUND_MARGIN): { ok: true; mask: MaskImage; a: number; b: number; inlierShare: number } | { ok: false; reason: string }`.

**Algorithm (the tests don't determine it):**
- Sample on a grid of `step = max(1, round(maskWidth / 160))` mask pixels.
- For each sample, find the photo pixel at its centre. Its wall hit comes from `pixelToWall` against the left and right walls; take the nearer valid hit that lies within the wall's extent (x∈[0,w], y∈[0,h]).
- With a hit, the wall depth `Z` is the camera-space z of `wallToWorld(hit)`, i.e. `(R·(P − C)).z`. Read the model value `m` bilinearly from `depth` at that photo pixel scaled to depth resolution.
- Fit `m ≈ a·(1/Z) + b` by trimmed least squares:
  - fit on all samples;
  - keep the 60% with the smallest |residual|;
  - refit; repeat 4 times.
- Fail if fewer than 50 wall samples are left, or if `a ≤ 0`. Reasons:
  - "Not enough of the walls is visible to detect the foreground."
  - "The depth model's result doesn't match the walls."
- Then mark every mask pixel (not just samples) whose wall hit is valid. It becomes 255 when the estimated depth `Zest = a/(m − b)` (with `m − b ≤ 0` treated as far) is less than `Z − margin`.
- Pixels that hit no wall stay 0.
- `inlierShare` is the share of samples within 2× the final RMS residual.

- [ ] **Step 1: Write the failing tests.** Build a synthetic `DepthMap` at 320×240 for `lookCamera` on `TRUTH_ROOM`, with `m = 3000/Z + 0.2`:
  - Everywhere on the walls, `m` comes from the true wall Z.
  - A "table" box occupies image rows 60–85% and columns 30–60%, with `Z = wallZ − 40`.
  - A "chandelier" blob near the top centre has `Z = wallZ − 60`.
  - Assertions:
    1. `fitForeground(...)` is ok, with `a` close to 3000 within 2% and `b` close to 0.2 within 0.05.
    2. More than 95% of mask pixels inside the table box are 255.
    3. Less than 1% of wall pixels outside both blobs are 255.
    4. A blob only 3" in front of the wall stays clear, because it is under the margin.
    5. Uniformly scaling `m` by 10 still gives the same mask, because the fit absorbs scale.
    6. A depth map that is constant everywhere gives `ok: false`.
    7. The mask size equals `maskSize(photo)` for a 2560×1920 photo.
- [ ] **Step 2:** Run `npx vitest run tests/calc/foreground.test.ts`. Expect FAIL (module missing).
- [ ] **Step 3: Implement** in `src/calc/foreground.ts`.
- [ ] **Step 4:** Run `npx vitest run`. Expect all PASS. The test file finishes in under 3 s.
- [ ] **Step 5: Commit** `feat: fit monocular depth to the calibrated walls`.

### Task 4: Depth model in a worker

**Files:**
- Modify: `package.json`, `package-lock.json` (`npm install @huggingface/transformers@^4.3.2`)
- Create: `src/depth/depthWorker.ts`, `src/depth/depthModel.ts`
- Test: `tests/depth/depthModel.test.ts`

**Interfaces:**
- Consumes: `DepthMap` from Task 3.
- Produces:
  - `DEPTH_MODEL = 'onnx-community/depth-anything-v2-small'`. This is the one place the model id lives.
  - `type DepthProgress = { phase: 'download'; fraction: number } | { phase: 'running' }`.
  - `estimateDepth(photo: Blob, onProgress?: (p: DepthProgress) => void): Promise<DepthMap>`. It rejects with an `Error` whose message is plain English, e.g. "Couldn't download the foreground model. Check the connection; you can still paint the foreground by hand."
  - `combineProgress(files: Record<string, { loaded: number; total: number }>): number` aggregates across model files and returns 0..1.
  - Worker message protocol:
    - in: `{ id: number; photo: Blob }`;
    - out: `{ id; type: 'progress'; progress: DepthProgress } | { id; type: 'done'; width; height; data: Float32Array }` (data transferred) `| { id; type: 'error'; message: string }`.

**Decisions:**
- The worker is created lazily via `new Worker(new URL('./depthWorker.ts', import.meta.url), { type: 'module' })` and reused.
- `@huggingface/transformers` is imported only inside the worker, so the main bundle doesn't grow.
- Pipeline: `pipeline('depth-estimation', DEPTH_MODEL, { device, dtype, progress_callback })`.
  - Use `device: 'webgpu'` with `dtype: 'fp16'` when `navigator.gpu` gives an adapter.
  - Otherwise `device: 'wasm'` with `dtype: 'q8'`.
  - Keep the download in the tens of MB. Never use fp32.
- The result is `output.predicted_depth` (dims `[h, w]` or `[1, h, w]`), copied to a `Float32Array`.
- transformers.js caches model files in the browser Cache API itself. Don't add a second cache.
- Any failure inside the worker (fetch, session creation, inference) is caught and posted as `type: 'error'`.

- [ ] **Step 1: Write the failing tests:**
  - `combineProgress({})` = 0.
  - `combineProgress({ a: {loaded:5,total:10}, b: {loaded:0,total:30} })` = 0.125.
  - Files with `total: 0` are ignored.
  - `estimateDepth`, with a fake `Worker` installed on `globalThis` that echoes:
    - progress, then `done`, resolves to the `DepthMap` and forwards progress in order;
    - an `error` message rejects with that message;
    - a worker `error` event (the script failed to load) rejects with the download message above.
- [ ] **Step 2:** Run `npx vitest run tests/depth`. Expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npx vitest run`, `npx tsc --noEmit` and `npm run build`. Expect all PASS. The build prints a separate worker chunk, and the main chunk doesn't contain `onnxruntime`.
- [ ] **Step 5: Browser check.**
  - In `npm run dev`, call `estimateDepth` from the console on a small test image; for example, temporarily expose it on `window` behind `import.meta.env.DEV`, then remove it.
  - Confirm the model id resolves, the download completes with progress, and a `DepthMap` comes back.
  - Note the downloaded size in the report.
  - If the id 404s, use `onnx-community/depth-anything-v2-small` variants or `Xenova/depth-anything-small-hf`, and record which one worked.
- [ ] **Step 6: Commit** `feat: run Depth Anything in a web worker`.

### Task 5: Draw the foreground over the frames in the photo view

**Files:**
- Modify: `src/scene/viewport.ts`
- Test: `tests/scene/viewport.test.ts` (or the existing viewport test file)

**Interfaces:**
- Consumes: the viewport's photo texture and letterbox rectangle (`viewport.ts` ~354).
- Produces: `Viewport.setForeground(mask: { key: string; canvas: HTMLCanvasElement } | null): void`. The canvas is the grayscale mask at mask size; white means foreground.

**Decisions:**
- A second scene with an `OrthographicCamera(-1, 1, 1, -1, 0, 1)` and one `PlaneGeometry(2, 2)` mesh, with a `MeshBasicMaterial`:
  - `map` = the photo texture (same sRGB texture the background uses);
  - `alphaMap` = the mask texture (linear filtering, so edges soften by a pixel);
  - `transparent: true`, `depthTest: false`, `depthWrite: false`.
- It renders right after the main render, only when `photoView()` and a mask are set. Use `autoClear = false` for that pass and the same viewport rectangle as the photo view.
- Swapping masks disposes the old texture; the same key keeps the texture.
- Export PNG captures the overlay because it is in the drawing buffer (`preserveDrawingBuffer: true` already).

- [ ] **Step 1: Write the failing tests.** jsdom has no WebGL; follow how existing viewport tests stub the renderer, or test a small exported helper `foregroundPassNeeded(view, hasRoom, hasMask)`:
  - true only for `('photo', true, true)`;
  - `setForeground(null)` after a mask disposes its texture (spy on `dispose`).
- [ ] **Step 2:** Run the tests. Expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npx vitest run`. Expect PASS.
- [ ] **Step 5: Manual check.** Set a mask by hand in dev: a canvas with a white rectangle over the table, passed via `setForeground`.
  - In the Photo view, a frame dragged behind the table is hidden by it.
  - The Corner, Left and Right views are unaffected.
  - Export PNG shows the occlusion.
- [ ] **Step 6: Commit** `feat: composite the foreground mask over frames`.

### Task 6: Foreground controller: auto-detect, status, fallback

**Files:**
- Create: `src/ui/foreground.ts`
- Modify: `src/ui/roomPanel.ts` (status line + "Edit foreground…" button), `src/ui/app.ts` (create the controller and call `sync()` where the room controller syncs)
- Test: `tests/ui/foreground.test.ts`

**Interfaces:**
- Consumes:
  - `estimateDepth` (Task 4), `fitForeground` and `DepthMap` (Task 3);
  - `MaskImage`, `maskSize`, `emptyMask`, `maskToRGBA`, `rgbaToMask` (Task 2);
  - `isRoomSolved` and `solveProjectRoom`;
  - `PhotoStore`, `prunePhotosFor`;
  - `Viewport.setForeground` (Task 5).
- Produces:
  - `createForegroundController(deps: { project: () => Project; photos: PhotoStore; store: Store; viewport: { setForeground(m: { key: string; canvas: HTMLCanvasElement } | null): void }; changed: () => void; estimate?: typeof estimateDepth; toPng?: (m: MaskImage) => Promise<Blob>; fromPng?: (b: Blob) => Promise<MaskImage> })`;
  - it returns `{ sync(): void; status(): ForegroundStatus; edit(): void }`;
  - `type ForegroundStatus = { state: 'none' | 'detecting'; fraction?: number } | { state: 'ready' } | { state: 'failed'; message: string }`.

**Behaviour:**
- `sync()` runs on every refresh and is cheap.
  - When the room is calibrated, `room.mask` is null, and detection hasn't been tried this session for this photo key, it starts detection:
    - get the photo blob;
    - `estimate`, then `fitForeground` with the current camera;
    - `toPng`, then `photos.put`;
    - set `room.mask = key` only if `deps.project()` is the same object and its `room.photo.key` is unchanged (review focus 3);
    - call `changed()` and push the mask to the viewport.
  - When `room.mask` is set, it loads it (cached by key) and pushes it to the viewport. With no room or no mask, it calls `setForeground(null)`.
- Failure (estimate rejects or the fit fails) gives `failed` with the message. Nothing is thrown, and it doesn't retry automatically for that photo this session. The status line offers "Try again".
- The room panel shows one line under the calibration status:
  - "Finding the foreground… 42%";
  - "Foreground: detected · Edit…";
  - "Foreground: none found · Edit…";
  - or the failure message plus "Try again · Paint by hand…".
- `edit()` opens the Task 7 editor on the current mask, or on `emptyMask` when there is none.
- The default `toPng` and `fromPng` use a canvas (`toBlob('image/png')`, then `createImageBitmap`).
- The old mask key is pruned via `prunePhotosFor` after a new one is saved.

- [ ] **Step 1: Write the failing tests** with a fake photo store, a fake `estimate` that returns the Task 3 synthetic depth, and identity-ish `toPng`/`fromPng` fakes:
  - A calibrated project with `mask: null` goes through `sync()`: status becomes `detecting`, then `ready`; `room.mask` is a stored key; `changed` is called once; `setForeground` gets a canvas-bearing object.
  - A second `sync()` doesn't estimate again.
  - An uncalibrated room never calls `estimate`.
  - Review focus 2: `estimate` rejects, status is `failed` with the message, no unhandled rejection (a Vitest `unhandledRejection` listener sees none), and `room.mask` stays null.
  - Review focus 3: the project switches before `estimate` resolves, so the original project's `room.mask` stays null and `changed` is not called.
- [ ] **Step 2:** Run `npx vitest run tests/ui/foreground.test.ts`. Expect FAIL.
- [ ] **Step 3: Implement**, and wire it into the room panel and the app.
- [ ] **Step 4:** Run `npx vitest run` and `npx tsc --noEmit`. Expect PASS. `wc -l src/ui/app.ts` is 372 or less.
- [ ] **Step 5: Commit** `feat: detect the foreground automatically after calibration`.

### Task 7: Add/erase brush editor

**Files:**
- Create: `src/ui/maskEditor.ts`
- Modify: `src/ui/foreground.ts` (`edit()` opens it; Save stores the mask like detection does)
- Test: `tests/ui/maskEditor.test.ts`

**Interfaces:**
- Consumes: `MaskImage` and `stampBrush` (Task 2).
- Produces: `openMaskEditor(opts: { photo: HTMLCanvasElement; mask: MaskImage; detect?: () => Promise<MaskImage>; onSave: (m: MaskImage) => void }): { close(): void }`.

**Behaviour:**
- It is a modal like the calibrator (`src/ui/calibrator.ts`): the photo fits the dialog, with the mask tinted red at 45% opacity over it.
- Controls:
  - a segmented Add / Erase;
  - a brush size slider, 4–80 photo-display px (default 24), shown as a circle cursor;
  - Undo (up to 20 strokes);
  - Clear;
  - "Detect again" (only when `detect` is given; replaces the mask after a confirm, "Detecting again replaces your brush edits. Continue?");
  - Cancel and Save.
- A stroke stamps along the pointer path, spaced at most a radius/2 apart, so fast drags have no gaps. Holding Alt while painting does the opposite tool.
- Escape cancels, after a confirm if there are edits. Save calls `onSave` with a copy.

- [ ] **Step 1: Write the failing tests** in jsdom, with display scale 1 and the same pointer-event helpers the calibrator tests use:
  - pointerdown/move/up from (10,10) to (60,10) in Add with size 10 makes every mask pixel on y=10 between x=10 and 60 equal 255;
  - Erase over the same path clears it;
  - Undo restores the mask before the stroke;
  - Save passes a mask equal to the edited one, and changing the editor afterwards doesn't change what was passed;
  - Cancel doesn't call `onSave`.
- [ ] **Step 2:** Run. Expect FAIL.
- [ ] **Step 3: Implement**, and hook up `edit()` and "Detect again" (re-run estimate and fit, ignoring the once-per-session guard).
- [ ] **Step 4:** Run `npx vitest run` and `npx tsc --noEmit`. Expect PASS.
- [ ] **Step 5: Commit** `feat: add/erase brush for the foreground mask`.

### Task 8: Version 0.3.0 and end-to-end check

**Files:**
- Modify: `package.json`, `package-lock.json` (2 places), `src/version.ts`

- [ ] **Step 1: Bump** to 0.3.0 everywhere. Running `grep -rn "0\.2\.0" package.json src/version.ts` prints nothing, and `package-lock.json`'s two root entries read 0.3.0.
- [ ] **Step 2:** Run `npx vitest run` and `npm run build`. Expect all PASS.
- [ ] **Step 3: Manual check** in `npm run dev` with the owner's calibrated "Living Room location.JPG" project (never commit the photo):
  - Detection starts by itself, shows progress, and ends "Foreground: detected".
  - The table, chairs and chandelier cover a frame dragged behind them in the Photo view.
  - The brush fixes a chair leg.
  - Reload keeps the mask.
  - Export the project, delete it, re-import it: the mask comes back.
  - With the network off in devtools and a fresh project, the failure message shows, frames draw on top, and "Paint by hand…" works.
  - Cross-corner drag still works.
- [ ] **Step 4: Commit** `chore: version 0.3.0`.
