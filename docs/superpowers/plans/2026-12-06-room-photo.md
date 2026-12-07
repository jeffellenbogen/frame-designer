# Room-Photo Mode Implementation Plan (Plan 2 of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn on the **Room photo** mode:
- load a photo of a room corner
- calibrate it by dragging lines along the ceiling and floor lines of the two walls
- solve the camera
- show frames at true scale on either wall in a 3D corner textured with the photo
- offer a photo view that renders the frames from the original camera over the photo

**Architecture:**
- **Pure, unit-tested math in `src/calc/`:**
  - `roomGeometry.ts` holds the room's coordinate conventions.
  - `calibration.ts` holds the camera solve, projection and back-projection.
  - `unwarp.ts` resamples a wall into a straight-on image.
- **Storage:** the photo lives in IndexedDB, not `localStorage`, which is far too small for photos. The project holds only a key to it.
- **Scene:** `src/scene/` gains `roomEnv.ts` (walls, floor, light) and `roomViews.ts` (camera poses). `viewport.ts` only delegates to them.
- **UI:** the calibration screen is a full-window overlay (`src/ui/calibrator.ts`), like the shop sheet. The left-panel room section is its own file (`src/ui/roomPanel.ts`) because `app.ts` is already at 346 lines.

**Tech Stack:**
- Unchanged: Vite 8, TypeScript (strict), Three.js 0.187, Vitest + jsdom.
- New dev dependency: `fake-indexeddb`, for tests only.
- No new runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-12-06-frame-visualizer-design.md`, section "How the room-photo mode works → Calibration", plus the room-photo views listed under "Views".

**Later plan (not in this one):** Plan 3, foreground detection (depth model, occlusion mask, brush). The photo view built here draws frames on top of everything. Plan 3 adds the mask.

## Global Constraints

- **Units:** inches everywhere. 1 Three.js unit = 1 inch. Photo coordinates are pixels of the *stored* (downscaled) photo, with the origin at the top-left and y pointing down.
- **Unchanged from Plan 1:**
  - Fractions are shown to the nearest 1/32" (`formatInches`).
  - Every frame dimension comes from `computeFrame`.
  - Laptop/desktop only.
- **Room world frame (single source: `src/calc/roomGeometry.ts`):**
  - y is up; the floor is y = 0 and the ceiling is y = wall height.
  - The corner's vertical edge is the y axis.
  - The **right wall** is the plane z = 0, spanning x ∈ [0, rightWidth], with its face toward +z.
  - The **left wall** is the plane x = 0, spanning z ∈ [0, leftWidth], with its face toward +x.
  - The camera stands in the quadrant x > 0, z > 0.
- **Placement on a room wall** keeps Plan 1's meaning:
  - `placement.x` is the frame center from the wall's left edge, as seen facing that wall.
  - `placement.y` is the center height above the floor.
  - On the right wall, the left edge is the corner, so the point is (x, y, 0).
  - On the left wall, the left edge is the far end, so the point is (0, y, leftWidth − x). The frame is rotated +90° about y, so its front faces +x.
  - A frame whose `placement.wall` is `'main'` is shown on the **right** wall in room mode. In plain-wall mode, every frame shows on the one wall, whatever its `placement.wall`. Switching modes never rewrites `placement.wall`.
- **Camera convention inside `calibration.ts`:** computer-vision style, with x right, y down and z forward. `rotation` maps world to camera. Only `roomViews.ts` converts this to Three.js (which looks down −z with y up).
- **Principal point:** the image center, with square pixels. The app does no lens correction (spec constraint).
- **Lens value:** a 35 mm-equivalent focal length converts to pixels by the diagonal: `focalPx = focal35 × hypot(w, h) / 43.2666`.
- **Accuracy target:** within about 1" across a wall (spec).
- **Privacy:** the stored photo is re-encoded through a canvas, which strips EXIF and GPS. Room photos are never committed: `*.JPG`, `*.jpg`, `*.jpeg`, `*.HEIC` and `*.heic` are already git-ignored, and `.superpowers/` too.
- **File size:** keep files under about 350 lines. `app.ts` must not grow by more than about 25 lines; new room UI goes in its own files.
- **Version:** this plan ships as **0.2.0**, set in Task 7, pending the owner's approval of a minor bump. Update every place the version string appears: `package.json` and `src/version.ts`, which feeds the header, the shop sheet and the export file.

## Review Focus

1. **Lines on the wrong wall, swapped left/right, or a floor line drawn on top of its ceiling line.** `solveRoom` returns `{ ok: false }` with a plain-language reason. It never returns a camera behind a wall or a zero or negative wall height. Ceiling and floor lines that are parallel *in the image* are legitimate (a wall seen straight-on) and must still solve. *(Task 2 tests `rejects swapped walls`, `rejects a floor line on top of the ceiling line`, `solves a wall seen straight-on`.)*
2. **A frame that is too big for, or placed off, the wall it hangs on in room mode, including after switching it from the 144" wall to the 94" wall.** The placement clamps to *that* wall's width × height. *(Task 4 test `wallSizeFor`, `clamps to the wall it hangs on`.)*
3. **Deleting a project whose photo another project still uses (after Duplicate).** The shared photo stays. A photo is removed only when no saved project references it. *(Task 1 test `prunePhotos keeps shared photos`.)*
4. **Importing a project file whose room data is damaged, or whose photo is missing.** The import succeeds. Bad lines are dropped. A missing or invalid photo sets `room` to null, and the import says so. *(Task 1 tests `sanitizeRoom`, `readProjectFile without photos`.)*
5. **A photo with no lens value in its EXIF (a screenshot, an edited export), or a portrait photo.** Four lines still solve. Three lines with no lens value give the message "Add the fourth line, or enter the lens focal length." *(Task 2 test `three lines need a lens value`; Task 3 test `readFocal35 returns null without EXIF`.)*

---

## File map

| File | Status | Responsibility |
|---|---|---|
| `src/model/types.ts` | modify | `Pt`, `Segment`, `RoomLineId`, `RoomSetup`; `Project.room: RoomSetup \| null` |
| `src/model/room.ts` | create | `defaultRoom`, `sanitizeRoom`, `roomWallOf` |
| `src/model/photoStore.ts` | create | IndexedDB photo store, `prunePhotos` |
| `src/model/store.ts` | modify | sanitize `room` on load; export/import carry photos |
| `src/model/exif.ts` | create | `readFocal35` (a minimal JPEG EXIF reader) |
| `src/calc/roomGeometry.ts` | create | world conventions: `wallToWorld`, `wallSize`, `wallFrame` |
| `src/calc/calibration.ts` | create | `solveRoom`, `projectPoint`, `projectSegment`, `pixelToWall`, focal conversions |
| `src/calc/unwarp.ts` | create | `unwarpWall`: straight-on wall image from the photo |
| `src/ui/roomPhoto.ts` | create | `loadRoomPhoto(file)`: decode, downscale, read lens; `photoToCanvas` |
| `src/scene/roomViews.ts` | create | `threeCameraFrom`, `roomViewPose` |
| `src/scene/roomEnv.ts` | create | `buildRoomEnv`: textured walls, floor, light setup |
| `src/scene/placement.ts` | modify | `wallSizeFor(project, spec)` |
| `src/scene/viewport.ts` | modify | room mode: env, two-wall placement and drag, room views, photo view letterbox |
| `src/ui/calibrator.ts` | create | full-window calibration overlay (lines, loupe, outlines, previews) |
| `src/ui/calibratorDraw.ts` | create | pure helpers for the overlay: `fitRect`, `hitHandle`, `loupeRect`, `extendToImage` |
| `src/ui/roomPanel.ts` | create | left-panel Room section |
| `src/ui/frameForm.ts` | modify | "Wall" select (Left/Right) in room mode |
| `src/ui/projectList.ts` | modify | async export/import with photos; prune photos on delete; "Room photo" in New |
| `src/ui/app.ts` | modify | enable the mode, room panel, view buttons per mode, load the photo into the viewport |
| `src/styles.css` | modify | calibrator overlay, room panel |
| `package.json`, `src/version.ts` | modify | 0.2.0 |

---

### Task 1: Room data, photo store, export/import with photos

**Files:**
- Modify: `src/model/types.ts`, `src/model/store.ts`, `package.json` (dev dep `fake-indexeddb`)
- Create: `src/model/room.ts`, `src/model/photoStore.ts`
- Test: `tests/room.test.ts`, `tests/photoStore.test.ts`, `tests/store.test.ts` (extend)

**Interfaces:**
- Consumes: `Project`, `withShopDefaults`, `exportProject`, `importProject` (Plan 1).
- Produces:
  ```ts
  // types.ts
  export interface Pt { x: number; y: number }
  export type Segment = [Pt, Pt];
  export type RoomLineId = 'leftCeiling' | 'leftFloor' | 'rightCeiling' | 'rightFloor';
  export interface RoomSetup {
    photo: { key: string; width: number; height: number }; // stored photo's pixel size
    wallHeight: number; leftWidth: number; rightWidth: number; // inches
    focal35: number | null;                                     // 35 mm-equivalent mm
    lines: Partial<Record<RoomLineId, Segment>>;
  }
  // Project.room: RoomSetup | null   (schemaVersion stays 1: the field already exists as null)

  // room.ts
  export const ROOM_LINE_IDS: RoomLineId[]; // order: leftCeiling, leftFloor, rightCeiling, rightFloor
  export function defaultRoom(photo: RoomSetup['photo'], focal35: number | null, wall: { width: number; height: number }): RoomSetup;
  export function sanitizeRoom(raw: unknown): RoomSetup | null;
  export function roomWallOf(spec: FrameSpec): 'left' | 'right';   // 'left' stays left; 'main' and 'right' → 'right'

  // photoStore.ts
  export interface PhotoStore {
    put(blob: Blob): Promise<string>;          // returns a new random key
    get(key: string): Promise<Blob | null>;
    remove(key: string): Promise<void>;
    keys(): Promise<string[]>;
  }
  export function createPhotoStore(factory?: IDBFactory): PhotoStore; // DB 'frame-designer-photos', store 'photos'
  export async function prunePhotos(photos: PhotoStore, referenced: Set<string>): Promise<number>; // removes unreferenced, returns count

  // store.ts
  export function exportProject(p: Project, photos?: Record<string, string>): string; // wrapper gains `photos` (key → data URL) only when non-empty
  export function readProjectFile(json: string): { project: Project; photos: Record<string, string> };
  // importProject(json) keeps its signature and returns readProjectFile(json).project
  ```

- [ ] **Step 1: Write the failing tests**
  - `tests/room.test.ts`:
    - `defaultRoom` sets `wallHeight` = wall.height, `leftWidth` = `rightWidth` = wall.width, and `lines` = `{}`.
    - `sanitizeRoom`:
      - `null`, `{}`, a missing photo key, or photo width ≤ 0 → `null`.
      - A valid room passes through unchanged.
      - A line with a non-finite coordinate, a line with only one point, and an unknown line id are each dropped, while the others are kept.
      - `wallHeight`, `leftWidth` or `rightWidth` ≤ 0 or non-finite → `null`.
      - `focal35` that is ≤ 0 or non-numeric → `null` in that field (the room is kept).
    - `roomWallOf`: `'main'` → `'right'`, `'left'` → `'left'`, `'right'` → `'right'`.
  - `tests/photoStore.test.ts` (use `new IDBFactory()` from `fake-indexeddb` per test for isolation):
    - The bytes from `put` → `get` are equal, and the blob type is kept.
    - `get('nope')` → `null`.
    - `remove` then `get` → `null`.
    - `keys` lists the stored keys.
    - `prunePhotos keeps shared photos`: with keys A and B and referenced = {A}, it removes only B and returns 1.
  - `tests/store.test.ts`:
    - `exportProject(p, { k: 'data:image/jpeg;base64,AAAA' })` → the parsed wrapper has `photos.k`.
    - `exportProject(p)` has no `photos` key.
    - `readProjectFile` round-trips the project and photos.
    - `readProjectFile without photos` → `photos` = `{}`.
    - Photo values that don't start with `data:image/` are dropped.
    - A project whose `room` is damaged loads with `room: null` (through `load` and through `importProject`).

- [ ] **Step 2: Run them and watch them fail.** Run `npx vitest run tests/room.test.ts tests/photoStore.test.ts tests/store.test.ts`. Expected: FAIL, because the modules or exports are missing.

- [ ] **Step 3: Implement.**
  - `npm i -D fake-indexeddb`.
  - Store photos as `{ bytes: ArrayBuffer, type: string }`, not as a Blob. Blobs don't survive structured cloning in jsdom + fake-indexeddb.
  - Keys come from `crypto.randomUUID()`.
  - `withShopDefaults` (which runs on load and import) also sets `room: sanitizeRoom(raw.room)`.

- [ ] **Step 4: Run them and watch them pass.** Run `npm test`. Expected: all pass, including Plan 1's 94 tests.

- [ ] **Step 5: Commit.** `git commit -m "feat: room setup data, IndexedDB photo store, photos in project files"`

---

### Task 2: Room geometry and camera solve

**Files:**
- Create: `src/calc/roomGeometry.ts`, `src/calc/calibration.ts`
- Test: `tests/calibration.test.ts`

**Interfaces:**
- Consumes: `Pt`, `Segment`, `RoomLineId`, `RoomSetup` (Task 1).
- Produces:
  ```ts
  // roomGeometry.ts
  export type Vec3 = [number, number, number];
  export type RoomWall = 'left' | 'right';
  export interface RoomDims { wallHeight: number; leftWidth: number; rightWidth: number }
  export function wallSize(wall: RoomWall, room: RoomDims): { width: number; height: number };
  export function wallToWorld(wall: RoomWall, x: number, y: number, room: RoomDims): Vec3;   // see Global Constraints
  export function wallFrame(wall: RoomWall, room: RoomDims): { origin: Vec3; rotationY: number }; // right: (0,0,0), 0; left: (0,0,leftWidth), +π/2
  export function worldToWall(wall: RoomWall, p: Vec3, room: RoomDims): { x: number; y: number };

  // calibration.ts
  export interface RoomCamera {
    imageWidth: number; imageHeight: number;
    focalPx: number;
    rotation: number[];   // 9 numbers, row-major, world → camera (x right, y down, z forward)
    position: Vec3;       // camera center in room inches
  }
  export interface SolveInput { imageWidth: number; imageHeight: number; lines: Partial<Record<RoomLineId, Segment>>; wallHeight: number; focal35: number | null }
  export type SolveResult =
    | { ok: true; camera: RoomCamera; solvedFocal35: number | null; floorAgreement: number | null; warnings: string[] }
    | { ok: false; reason: string; missing: RoomLineId[] };
  export function focalPxFrom35(focal35: number, w: number, h: number): number;
  export function focal35FromPx(focalPx: number, w: number, h: number): number;
  export function solveRoom(input: SolveInput): SolveResult;
  export function solveProjectRoom(room: RoomSetup): SolveResult;  // adapter
  export function projectPoint(cam: RoomCamera, p: Vec3): Pt | null;           // null when camera-space z ≤ 1e-6
  export function projectSegment(cam: RoomCamera, a: Vec3, b: Vec3): Segment | null; // clipped to camera-space z ≥ 0.1
  export function pixelToWall(cam: RoomCamera, p: Pt, wall: RoomWall, room: RoomDims): { x: number; y: number } | null; // null if ray misses (parallel or behind)
  ```

**The solve.** This algorithm was prototyped and checked before planning. On a synthetic 2560 × 1920 view of the sample room, it recovers the camera exactly from clean lines. With ±1 px of line error, the wall error is 0.28" for 4 lines and 0.38–0.76" for 3 lines. A 5% error in the lens value costs about 5" with 3 lines.

1. **Lines and planes.**
   - Each segment becomes a homogeneous line `l = p1 × p2`.
   - With `K = [[f,0,cx],[0,f,cy],[0,0,1]]`, where `cx = w/2` and `cy = h/2`, the plane through the camera and line `l` has the normal `n = normalize(Kᵀl)`.
2. **Required lines.** Both ceiling lines are required, plus at least one floor line. Otherwise return `ok: false` with `missing` set and the reason "Draw both ceiling lines and at least one floor line."
3. **Vanishing points.** A wall with both lines has the vanishing point `vp = l_ceiling × l_floor`, which is homogeneous and may be at infinity. Its direction in camera space is `normalize([vp.x − cx·vp.w, vp.y − cy·vp.w, f·vp.w])`.
4. **Focal length.**
   - **4 lines, both vanishing points finite:** `f² = −(vL − c)·(vR − c)` in pixel coordinates.
   - Use `focal35` instead when f² ≤ 0, when either vanishing point is at infinity (|w| < 1e-9 relative to the image size), or when there are only 3 lines.
   - If `focal35` is needed and is null, return `ok: false` with the reason "Add the fourth line, or enter the lens focal length."
   - With 4 lines and a known `focal35`, add a warning when the solved f differs from `focal35` by more than 15%.
5. **Wall directions.**
   - Each wall that has a vanishing point gets `d` from step 3.
   - A wall with only its ceiling line gets `d = normalize(dOther × n_ceiling)`.
   - Re-orthogonalize `dR` against `dL` (Gram–Schmidt).
6. **Signs.**
   - `rTop = K⁻¹ · (l_leftCeiling × l_rightCeiling)` is the corner-top ray, scaled so its z = 1.
   - For each wall, solve `rTop + t·d = μ·m` by least squares, where `m` is the ray through that wall's ceiling-segment midpoint. If `t < 0`, flip `d`.
   - Then `up = dL × dR`. This is forced by handedness (world z × x = y).
7. **Scale and position.**
   - The corner bottom is `rTop − h·up`. Each floor line requires `n·(rTop − h·up) = 0`.
   - Combine the floor lines by least squares: `h = Σ(n·up)(n·rTop) / Σ(n·up)²`.
   - If `h ≤ 1e-4`, `Σ(n·up)² < 1e-12`, or `h` isn't finite → `ok: false` with the reason "These lines don't form a corner — check that each line is on the wall it's named for."
   - Otherwise `s = wallHeight / h`, and `t_cam = s·rTop − wallHeight·up` is the world origin in camera space.
   - `rotation` = the matrix whose **columns** are `dR, up, dL` (world → camera).
   - `position = −rotationᵀ · t_cam`.
8. **Sanity checks.**
   - If `position.x ≤ 0` or `position.z ≤ 0` → `ok: false` with the reason "The solved camera ends up behind a wall — check that the left and right lines aren't swapped."
   - `floorAgreement` (when both floor lines are present) = `wallHeight × |h_left − h_right| / h`, where each `h_*` comes from that floor line alone. It is in inches.
   - `solvedFocal35` = `focal35FromPx(f)` when f came from the lines, otherwise null.

- [ ] **Step 1: Write the failing tests** in `tests/calibration.test.ts`.
  - **Helpers.**
    - A test helper `lookCamera(pos, target, roll, focalPx, w, h): RoomCamera` builds the truth camera:
      - forward = normalize(target − pos)
      - right = normalize(forward × (0,1,0))
      - down = forward × right
      - right and down are rotated by `roll` about forward
      - the rows are [right, down, forward]
    - Truth room: `wallHeight` 92.5, `leftWidth` 144, `rightWidth` 94. Image 2560 × 1920.
    - Truth camera: `lookCamera([80,62,110], [20,48,25], 0.03, 1000, 2560, 1920)`.
    - Segments are the projections of these world points:
      - leftCeiling (0,92.5,10)→(0,92.5,90)
      - leftFloor (0,0,30)→(0,0,80)
      - rightCeiling (8,92.5,0)→(70,92.5,0)
      - rightFloor (20,0,0)→(60,0,0)
    - The error metric `maxWallError(truth, est)` works over a 0.1-step grid of fractions of each wall's width and height:
      - For each grid point whose truth projection lands inside the image (and in front of the camera), back-project the truth pixel with `pixelToWall(est, …)`.
      - Take the distance to the true wall coordinates.
      - Return the max.
  - **Conventions.**
    - `wallToWorld('right', 10, 50, room)` → `[10, 50, 0]`.
    - `wallToWorld('left', 10, 50, room)` → `[0, 50, 134]`.
    - `worldToWall` inverts both.
    - `wallSize('left', room)` → `{ width: 144, height: 92.5 }`.
    - `focal35FromPx(focalPxFrom35(14, 4032, 3024), 4032, 3024)` ≈ 14.
  - **`projectPoint`.** `projectPoint` with the truth camera, and world point (0,92.5,0) projects onto the intersection of the two ceiling segments (≤ 1e-6 px).
  - **Solving.**
    - `four lines recover the camera`: position within 1e-6", `focalPx` within 1e-6, and `maxWallError` < 1e-6.
    - `three lines with the lens recover the camera`: drop rightFloor and set `focal35 = focal35FromPx(1000, 2560, 1920)`. Same tolerances. Repeat with leftFloor dropped instead.
    - `one-pixel noise stays within an inch`: add the deterministic offsets (±1, ±1) to the endpoints in turn, with the signs (−,−), (+,−), (−,+), (+,+) repeating. With 4 lines, `maxWallError` ≤ 1.0. With 3 lines (rightFloor dropped, exact lens), ≤ 1.0.
    - `floor agreement` is < 1e-6 with clean lines and > 0 with noise.
  - **Rejections and warnings.**
    - `three lines need a lens value`: 3 lines and `focal35: null` → `ok: false`, and the reason contains "lens focal length".
    - `missing lines`: only the two ceiling lines → `ok: false` with `missing` ⊇ ['leftFloor','rightFloor'].
    - `rejects swapped walls`: pass the left segments as the right ones and vice versa → `ok: false`.
    - `rejects a floor line on top of the ceiling line`: lines = leftCeiling, leftFloor = a copy of leftCeiling shifted 0.001 px, and rightCeiling, with the exact lens → `ok: false`, with no exception.
    - `solves a wall seen straight-on`: truth camera `lookCamera([47,46,150], [47,46,0], 0, 1000, 2560, 1920)`, which faces the right wall squarely, so its ceiling and floor lines are parallel in the image. Right-wall segments (5,92.5,0)→(90,92.5,0) and (5,0,0)→(90,0,0); left-wall segments (0,92.5,5)→(0,92.5,40) and (0,0,5)→(0,0,40), clipped to the part in front of the camera. Exact lens → `ok: true`, position within 1e-6". The right vanishing point is at infinity, so f comes from the lens.
    - `warns when solved lens disagrees`: 4 clean lines with `focal35` 30% off → `ok: true`, and one warning.
  - **Other functions.**
    - `projectSegment`: a segment from in front of the camera to behind it is clipped, and both returned endpoints are finite. A segment entirely behind → `null`.

- [ ] **Step 2: Run them and watch them fail.** Run `npx vitest run tests/calibration.test.ts`. Expected: FAIL (module missing).

- [ ] **Step 3: Implement `roomGeometry.ts` and `calibration.ts`** per the algorithm above. Write small local vector helpers (no dependency on three in `src/calc`).

- [ ] **Step 4: Run them and watch them pass.** Run `npm test`. Expected: all pass.

- [ ] **Step 5: Commit.** `git commit -m "feat: corner camera solve from ceiling and floor lines"`

---

### Task 3: Straight-on wall images, lens from EXIF, photo loading

**Files:**
- Create: `src/calc/unwarp.ts`, `src/model/exif.ts`, `src/ui/roomPhoto.ts`
- Test: `tests/unwarp.test.ts`, `tests/exif.test.ts`

**Interfaces:**
- Consumes: `RoomCamera`, `projectPoint`, `wallToWorld`, `wallSize`, `RoomDims` (Task 2); `PhotoStore` (Task 1).
- Produces:
  ```ts
  // unwarp.ts
  export interface RGBAImage { width: number; height: number; data: Uint8ClampedArray }
  export function unwarpWall(src: RGBAImage, cam: RoomCamera, wall: RoomWall, room: RoomDims,
                             pxPerInch: number, outside: [number, number, number]): RGBAImage;
  // Output: width = round(wallWidth·pxPerInch), height = round(wallHeight·pxPerInch). Row 0 is the TOP of the wall (y = wallHeight).
  // Column 0 is the wall's left edge (placement x = 0). Each output pixel samples the wall point at its center, bilinearly.
  // A point that projects outside the photo or behind the camera gets `outside` (alpha 255).
  export function wallTextureScale(room: RoomDims, maxPx = 2048, maxPerInch = 8): number; // min(maxPerInch, maxPx / max(leftWidth, rightWidth, wallHeight))

  // exif.ts
  export function readFocal35(bytes: ArrayBuffer): number | null; // JPEG APP1 Exif → Exif IFD (0x8769) → tag 0xA405 (SHORT); both byte orders

  // roomPhoto.ts
  export const MAX_PHOTO_EDGE = 2560;
  export interface LoadedPhoto { blob: Blob; width: number; height: number; focal35: number | null }
  export async function loadRoomPhoto(file: File): Promise<LoadedPhoto>; // throws Error with a user-facing message
  export async function photoToCanvas(blob: Blob): Promise<HTMLCanvasElement>;
  ```

- [ ] **Step 1: Write the failing tests.**
  - `tests/unwarp.test.ts`:
    - Reuse the Task 2 truth camera. Export `lookCamera` from a shared test helper `tests/helpers/roomCamera.ts`, and refactor Task 2's test to import it.
    - Build a 2560 × 1920 source in which a pixel is 255 when x < 1280 and 0 otherwise (gray, with alpha 255).
    - `unwarpWall(src, cam, 'right', room, 2, [200,200,200])`:
      - The output size is 188 × 185.
      - For each output pixel whose wall point projects at least 3 px from x = 1280 and inside the image, the red value is 255 or 0 as the projection side predicts.
      - Pixels whose wall point projects outside the image are 200.
    - The left wall output width is 288.
    - `wallTextureScale({wallHeight:92.5,leftWidth:144,rightWidth:94})` → 8.
    - `wallTextureScale({wallHeight:96,leftWidth:400,rightWidth:94})` → 5.12.
  - `tests/exif.test.ts`:
    - Build minimal JPEG bytes in the test: SOI, then an APP1 with "Exif\0\0", then a TIFF header. IFD0 has one entry 0x8769 pointing to an Exif IFD with one entry 0xA405 (type SHORT = 3, count 1, value 14).
    - The II (little-endian) version → 14. The MM (big-endian) version → 14.
    - `readFocal35 returns null without EXIF`: a JPEG with no APP1 → null.
    - Truncated bytes → null, with no throw.
    - A PNG signature → null.

- [ ] **Step 2: Run them and watch them fail.** Run `npx vitest run tests/unwarp.test.ts tests/exif.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement the modules.**
  - `loadRoomPhoto` (browser-only, no unit test; covered in Task 7):
    1. Read `file.arrayBuffer()`.
    2. Get `readFocal35`.
    3. Decode with `createImageBitmap(file)`, which applies EXIF orientation by default.
    4. On a decode failure, throw `Error("Couldn't read this photo. Use a JPEG or PNG — on iPhone, set Camera → Formats → Most Compatible, or share it as JPEG.")`.
    5. Draw it to a canvas so the long edge is ≤ `MAX_PHOTO_EDGE`, and `toBlob('image/jpeg', 0.9)`.
    6. Return the stored size.

- [ ] **Step 4: Run them and watch them pass.** Run `npm test`. Expected: all pass.

- [ ] **Step 5: Commit.** `git commit -m "feat: straight-on wall images, lens value from EXIF, room photo loading"`

---

### Task 4: 3D corner, room views, frames on two walls

**Files:**
- Create: `src/scene/roomViews.ts`, `src/scene/roomEnv.ts`
- Modify: `src/scene/placement.ts`, `src/scene/viewport.ts`
- Test: `tests/roomViews.test.ts`, `tests/placement.test.ts` (extend)

**Interfaces:**
- Consumes: Tasks 1–3 (`roomWallOf`, `solveProjectRoom`, `wallFrame`, `wallToWorld`, `worldToWall`, `wallSize`, `unwarpWall`, `wallTextureScale`, `RGBAImage`).
- Produces:
  ```ts
  // roomViews.ts
  export type RoomView = 'photo' | 'left' | 'right' | 'corner';
  export function threeCameraFrom(cam: RoomCamera): { position: THREE.Vector3; quaternion: THREE.Quaternion; fov: number; aspect: number }; // fov is vertical, in degrees
  export function roomViewPose(view: Exclude<RoomView, 'photo'>, room: RoomDims, fov: number, aspect: number): { position: THREE.Vector3; target: THREE.Vector3 };

  // roomEnv.ts
  export function buildRoomEnv(room: RoomDims, textures: { left: THREE.Texture | null; right: THREE.Texture | null }, photoView: boolean): THREE.Group;
  export function aimRoomLight(light: THREE.DirectionalLight, room: RoomDims): void;

  // placement.ts
  export function wallSizeFor(project: Project, spec: FrameSpec): Size; // room mode with a room → that wall's size; otherwise project.wall

  // viewport.ts
  export type ViewName = 'front' | 'angle' | 'orbit' | 'photo' | 'left' | 'right' | 'corner';
  // new method:
  setRoomPhoto(photo: { key: string; canvas: HTMLCanvasElement } | null): void;
  // existing onMove(frameId, {x, y}) now reports wall coordinates on the frame's own wall, clamped with wallSizeFor
  ```

**Behavior:**
- **When the scene shows a room.** In room mode, when `project.room` is set, the photo is loaded and `solveProjectRoom` is ok, the scene is the corner. Otherwise room mode falls back to the plain-wall scene, built from `project.wall`.
- **The corner scene:**
  - **Walls.** Each wall is a plane of its full size, placed with `wallFrame`.
  - **Textures.** Each wall uses a `CanvasTexture` of `unwarpWall`, at `wallTextureScale`, outside color `[207,204,198]`, sRGB. Textures are cached per signature (photo key + room + lines) and disposed on change.
  - **Floor.** A neutral floor plane (`0x8c8780`) spans x ∈ [0, rightWidth] and z ∈ [0, leftWidth]. There is no ceiling and no baseboard (the photo has its own).
- **Photo view.**
  - `scene.background` is a texture of the photo canvas.
  - The walls use `ShadowMaterial` (opacity 0.25), so frames cast soft shadows onto the photo. The floor is hidden.
  - The camera takes the pose from `threeCameraFrom`.
  - Controls are disabled.
  - The renderer canvas is letterboxed: it gets the largest rectangle with the photo's aspect that fits the container, centered with CSS, and `camera.aspect` = the photo aspect. Leaving photo view restores the full-size canvas.
- **Other views:**
  - `left`/`right`: straight-on and centered on that wall, fitted to wall width × height. The camera sits on the wall's normal.
  - `corner`:
    - target = (rightWidth/3, wallHeight/2, leftWidth/3)
    - direction = normalize(1, 0.25, 1)
    - distance = the fit distance for max(leftWidth, rightWidth) × wallHeight
  - `orbit`: as in Plan 1.
- **Frames:**
  - A frame on wall W is positioned at `wallToWorld(W, clamped.x, clamped.y)`, with `rotation.y = wallFrame(W).rotationY`.
  - Dragging raycasts onto that wall's plane (right: z = 0; left: x = 0), converts the hit back with `worldToWall`, and clamps with `wallSizeFor`.
  - The selection outline copies the frame group's position and quaternion, offset by moulding depth + 0.05 along the frame's local +z.
- **Size budget.** Keep `viewport.ts` under ~430 lines. Room logic lives in `roomEnv.ts` and `roomViews.ts`.

- [ ] **Step 1: Write the failing tests.**
  - `tests/roomViews.test.ts`:
    - `threeCameraFrom matches projectPoint`:
      1. Use the Task 2 truth camera.
      2. Build a `THREE.PerspectiveCamera(fov, aspect, 1, 2000)` with that position and quaternion.
      3. Call `updateMatrixWorld()`.
      4. For world points (0,92.5,0), (60,30,0) and (0,40,100), convert `.project(camera)` NDC to pixels: `x = (ndc.x+1)/2·w`, `y = (1−ndc.y)/2·h`.
      5. Each must match `projectPoint` within 1e-6 px.
    - `roomViewPose('right', …)`: the target is (47, 46.25, 0) and the position has the same x and y, with z > 0.
    - `roomViewPose('left', …)`: the target is (0, 46.25, 72) and the position has x > 0, with the same y and z.
  - `tests/placement.test.ts`:
    - `wallSizeFor`:
      - In room mode with a room, a 'left' frame → 144 × 92.5, and a 'main' frame → 94 × 92.5.
      - In wall mode → `project.wall`.
      - In room mode with `room: null` → `project.wall`.
    - `clamps to the wall it hangs on`: a 30"-wide frame at x = 130 on the right wall (94 wide) clamps to x = 79.

- [ ] **Step 2: Run them and watch them fail.** Run `npx vitest run tests/roomViews.test.ts tests/placement.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** `roomViews.ts`, `roomEnv.ts`, `wallSizeFor`, and the viewport changes described above.
  - The Three.js camera's world rotation matrix is `rotationᵀ · diag(1, −1, −1)` (camera → world, flipping y and z from computer-vision to Three.js).
  - fov = `2·atan(imageHeight / 2 / focalPx)` in degrees.

- [ ] **Step 4: Run them and watch them pass.** Run `npm test && npm run build`. Expected: all pass, and the build is clean.

- [ ] **Step 5: Commit.** `git commit -m "feat: 3D room corner with photo-textured walls, photo view, frames on either wall"`

---

### Task 5: Calibration overlay

**Files:**
- Create: `src/ui/calibrator.ts`, `src/ui/calibratorDraw.ts`
- Modify: `src/styles.css`
- Test: `tests/calibrator.test.ts`

**Interfaces:**
- Consumes:
  - `RoomSetup`, `ROOM_LINE_IDS` (Task 1)
  - `solveRoom`, `projectSegment`, `wallToWorld` (Task 2)
  - `unwarpWall`, `RGBAImage` (Task 3)
  - `inchField`, `numberField`, `button`, `el` (Plan 1 `fields.ts`)
- Produces:
  ```ts
  // calibratorDraw.ts (pure)
  export interface Fit { scale: number; ox: number; oy: number }       // canvas = photo·scale + offset
  export function fitRect(imgW: number, imgH: number, boxW: number, boxH: number, pad = 16): Fit;
  export function toCanvas(fit: Fit, p: Pt): Pt;
  export function toPhoto(fit: Fit, p: Pt): Pt;
  export function hitHandle(lines: RoomSetup['lines'], photoPt: Pt, radiusPhotoPx: number): { id: RoomLineId; end: 0 | 1 } | null; // nearest within radius
  export function loupeRect(pointer: Pt, size: number, box: { width: number; height: number }): { x: number; y: number }; // top-left, kept inside the box, flips away from edges
  export function extendToImage(seg: Segment, w: number, h: number): Segment | null; // the full line clipped to the image rectangle

  // calibrator.ts
  export interface CalibratorDeps {
    room: RoomSetup;                 // mutated in place
    photo: HTMLCanvasElement;        // the decoded stored photo
    onChange: () => void;            // autosave + re-render behind the overlay
  }
  export function openCalibrator(deps: CalibratorDeps): () => void;  // returns close(); a second call while open returns the existing close
  ```

**What the overlay contains:**
- **Side column**, in this order:
  1. A short instruction: "Drag along any straight stretch of each line: where the wall meets the ceiling, and where the baseboard meets the floor (its bottom edge, not its top). Both ceiling lines and one floor line are required; the fourth improves accuracy."
  2. Four line rows, in `ROOM_LINE_IDS` order. Each row has a color chip, a name ("Left wall · ceiling", "Left wall · floor", "Right wall · ceiling", "Right wall · floor"), the state ("set" or "not set"), and a Clear button. Clicking a row selects it.
     - Colors: left ceiling `#e8590c`, left floor `#f59f00`, right ceiling `#1c7ed6`, right floor `#15aabf`.
  3. Fields:
     - "Wall height (floor to ceiling)", "Left wall width", "Right wall width": `inchField`, positive.
     - "Lens (35 mm equivalent)": `numberField`, in mm, blank allowed (empty = null). The note reads "From the photo: 14 mm", or "Not in the photo".
  4. Status, from `solveRoom`:
     - the missing lines or the error reason; or
     - "Calibrated", plus "Lens solved: 13.6 mm" when 4 lines were used, plus "Floor lines agree within 3/16"" when both floors are set, plus any warnings.
  5. Two previews, "Left wall" and "Right wall": `unwarpWall` at 2 px/in into small canvases, debounced by 150 ms.
  6. A **Done** button.
- **Photo canvas**, which fills the rest of the window:
  - The photo is drawn with `fitRect`.
  - Each set line is drawn in its color with round endpoint handles (radius 6 px), plus a faint 1 px extension across the image (`extendToImage`).
  - When the solve is ok, wall outlines are drawn on top: the 4 edges of each wall plus the corner vertical, via `projectSegment` → `toCanvas`. Each is a 2 px white line over a 4 px rgba(0,0,0,.5) halo.
- **Interaction:**
  - Pressing on a handle (`hitHandle`, radius 10 canvas px ÷ scale) drags that endpoint.
  - Otherwise, pressing on the photo starts a new segment for the selected line (start = end = the press point), and dragging moves its end.
  - On release, a segment shorter than 10 photo px is discarded.
  - After a line is completed, the selection advances to the next unset line.
  - While pressing, a 160 px round loupe shows the photo at 4× around the pointer, with a crosshair, at `loupeRect`.
  - Every change calls `onChange` and re-solves.
- **Closing.** Escape or Done closes the overlay and restores focus.

- [ ] **Step 1: Write the failing tests** in `tests/calibrator.test.ts`.
  - `fitRect(2560,1920,1000,800,0)` → scale 0.390625, ox 0, oy 25.
  - `toPhoto(toCanvas(p))` round-trips.
  - `hitHandle` returns the nearest endpoint within the radius, and null outside it.
  - `loupeRect` near the right or bottom edge stays inside the box.
  - `extendToImage` of a horizontal segment in the middle spans x 0 → w. A segment of zero length → null.
  - DOM, with a stub 2560 × 1920 canvas:
    - `openCalibrator` renders 4 line rows with the names above.
    - Clear on a set line removes it from `room.lines` and calls `onChange`.
    - Pressing Escape removes the overlay.
    - A second `openCalibrator` while open does not add a second overlay.
    - With 2 lines set, the status text contains "Draw both ceiling lines".

- [ ] **Step 2: Run them and watch them fail.** Run `npx vitest run tests/calibrator.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `calibratorDraw.ts` and `calibrator.ts`.** In jsdom, guard every `getContext('2d')` call against null (jsdom returns null) so the DOM tests run.

- [ ] **Step 4: Run them and watch them pass.** Run `npm test && npm run build`. Expected: all pass.

- [ ] **Step 5: Commit.** `git commit -m "feat: room calibration overlay with line tools, loupe, live outlines and previews"`

---

### Task 6: Room panel, app wiring, project files with photos

**Files:**
- Create: `src/ui/roomPanel.ts`
- Modify: `src/ui/app.ts`, `src/ui/frameForm.ts`, `src/ui/projectList.ts`, `src/styles.css`
- Test: `tests/roomPanel.test.ts`, `tests/projectList.test.ts` (extend)

**Interfaces:**
- Consumes: everything above.
- Produces:
  ```ts
  // roomPanel.ts
  export interface RoomPanelDeps {
    project: Project;
    choosePhoto: () => void;        // opens the file picker; the app handles loadRoomPhoto → photos.put → defaultRoom / replace
    calibrate: () => void;          // opens the calibrator
  }
  export function renderRoomPanel(deps: RoomPanelDeps): HTMLElement;
  // projectList.ts
  export async function exportProjectFile(p: Project, photos: PhotoStore): Promise<void>; // embeds the room photo as a data URL
  export async function importProjectWithPhotos(json: string, photos: PhotoStore): Promise<{ project: Project; notice: string | null }>;
  // ProjectsDeps gains `photos: PhotoStore`
  ```

**Behavior:**
- **Mode switch.** The Room photo mode button is enabled, and its "Coming in a later version" tooltip removed.
- **Projects dialog → New.** It offers "Room photo" alongside "Plain wall" and "Frame only".
- **Left panel in room mode.** It shows the Room section instead of the plain-wall section:
  - With no room: "Choose room photo…" and a hint ("A photo of the corner where the art will hang. Measure the wall height and both wall widths first.").
  - With a room:
    - a thumbnail
    - "Walls: 92 1/2" tall · left 144" · right 94""
    - a status line from `solveProjectRoom`: "Calibrated" or "Not calibrated yet"
    - "Calibrate…"
    - "Replace photo…", which asks `confirm("Replacing the photo clears the calibration lines. Continue?")` when lines exist
- **Choosing a photo:**
  1. `loadRoomPhoto` → `photos.put`.
  2. For a new room, `defaultRoom(photo, focal35, project.wall)`. When replacing, update `room.photo` and `room.focal35`, and clear the lines.
  3. Save.
  4. Load the canvas into the viewport.
  5. Open the calibrator.
  6. Errors show in the banner.
  7. After a replace, prune photos (below).
- **View buttons.** They are rebuilt per mode:
  - Room mode with a solved room: Photo · Left wall · Right wall · Corner · Orbit, defaulting to Photo.
  - Room mode, unsolved: Front · Angle · Orbit on the plain-wall fallback. The stage hint reads "Calibrate the room photo to place frames in it."
  - Other modes are unchanged.
- **Loading the photo.** The app loads the photo canvas (`photos.get` → `photoToCanvas`) whenever the project's `room.photo.key` changes, and calls `viewport.setRoomPhoto`. It ignores a load that finishes after the project has changed, so a stale key never lands.
- **Frame form.** In room mode, the frame form shows "Wall" (Left / Right) above the placement fields. Its value is `roomWallOf(frame)`. Changing it sets `placement.wall`.
- **Projects dialog → Delete.** After deleting, call `prunePhotos(photos, keys referenced by the remaining saved projects)`. Fire-and-forget; errors are ignored.
- **Export.** It embeds the photo. Import uses `readProjectFile`:
  1. Store each photo with `photos.put`, and remap `room.photo.key` to the new key.
  2. If the room's photo is not in the file, set `room = null` and report "Imported — the room photo wasn't in the file; choose it again."
- **Budget.** `app.ts` grows by about 25 lines at most. Everything else goes in `roomPanel.ts` and small helpers.

- [ ] **Step 1: Write the failing tests.**
  - `tests/roomPanel.test.ts`:
    - With `room: null`, there is a "Choose room photo…" button, and clicking it calls `choosePhoto`.
    - With a room and no lines, the status reads "Not calibrated yet" and there is a "Calibrate…" button.
    - With a room whose lines come from the Task 2 truth camera (clean, 4 lines), the status reads "Calibrated" and the walls line reads `92 1/2"`.
  - `tests/projectList.test.ts`:
    - `importProjectWithPhotos` (with an in-memory `PhotoStore` fake) stores the embedded photo, remaps `room.photo.key` to the new key, and returns `notice` null.
    - When the file lacks the photo, the helper returns `room: null` with a notice.

- [ ] **Step 2: Run them and watch them fail.** Run `npx vitest run tests/roomPanel.test.ts tests/projectList.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement it.** Wire it into `app.ts` as described.

- [ ] **Step 4: Run them and watch them pass.** Run `npm test && npm run build`. Expected: all pass, the build is clean, and `wc -l src/ui/app.ts` ≤ 372.

- [ ] **Step 5: Commit.** `git commit -m "feat: room photo mode in the app: room panel, views, wall choice, photos in project files"`

---

### Task 7: Version 0.2.0 and end-to-end check with the sample room

**Files:**
- Modify: `package.json`, `src/version.ts`, and any test that pins `0.1.0`

- [ ] **Step 1: Bump the version** (once the owner has approved 0.2.0). `grep -rn "0\.1\.0" src tests package.json` must find nothing afterward except unrelated text. Commit: `git commit -m "chore: version 0.2.0"`.
- [ ] **Step 2: Run** `npm test && npm run build`. Expected: all pass, and the build is clean.
- [ ] **Step 3: Controller's manual check in the browser** (`.claude/launch.json` config `frame-designer`):
  1. Create a new Room photo project. Choose `Living Room location.JPG` from the project root (iPhone 15 ultra-wide, EXIF 14 mm, 4032 × 3024).
  2. Enter wall height 92 1/2", left wall 144" and right wall 94".
  3. Draw the left ceiling line along the top of the left wall, the right ceiling line along the top of the right wall, the right floor line where the right baseboard meets the floor, and a left floor line where any visible stretch of the left baseboard meets the floor.
  4. Expect:
     - "Calibrated".
     - The solved lens within 15% of 14 mm.
     - The left wall's outline far end meets the stair opening.
     - The right wall's outline runs off the right edge of the photo.
     - Both previews look straight-on, and the area beyond the photo is neutral.
  5. Done. In Photo view, a 23 3/4 × 27 3/4 frame on the right wall looks plausible in scale. Drag it, and switch it to the left wall. Check the Left wall, Right wall, Corner and Orbit views.
  6. Export the project, delete it, and import it: the photo and calibration come back.
  7. Reload the page: the project reopens with its photo.
  8. Record the solved lens against the EXIF value in the ledger. If the 4-line solve agrees with a *width*-based conversion (`focal35 × max(w,h) / 36`) clearly better than with the diagonal one, record a ruling and change `focalPxFrom35` in one place.
