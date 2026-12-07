# Core Frame Designer Implementation Plan (Plan 1 of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A working browser app with these parts:
- a frame designer with the full material stack
- true-scale 3D frames in **frame-only** and **plain-wall** modes
- a printable shop sheet: rough stock, milling, rabbet setup, miters, package cut sizes
- a check against the owner's own lumber

**Architecture:** All dimensional math lives in pure, unit-tested modules
(`src/calc/*`), each one function from inputs to results. The 3D scene
(`src/scene/*`) and the UI (`src/ui/*`) only consume those results, so the
model and the shop sheet can never disagree. Project state is one plain JSON
object, persisted to `localStorage`.

**Tech Stack:** Vite 6, TypeScript 5 (strict), Three.js r170+ (with
`OrbitControls`), Vitest with jsdom. No UI framework.

**Spec:** `docs/superpowers/specs/2026-12-06-frame-visualizer-design.md`

**Later plans (not in this one):**
- Plan 2: room-photo mode (line calibration, camera solve, 3D corner, photo view)
- Plan 3: foreground detection (depth model, occlusion mask, brush)

`Project.room` and `WallId` `'left' | 'right'` are reserved for Plan 2. This
plan doesn't implement them.

## Global Constraints

- Units are inches everywhere. 1 Three.js unit = 1 inch.
- Display format is a fraction reduced to the nearest 1/32", e.g. `105 17/32"`.
  The decimal goes in parentheses where noted, to 3 places.
- The app version is `0.1.0`. It is shown in the header and on the shop sheet.
  Bump the patch version for each later shipped fix (owner's global rule).
- Laptop/desktop browser only. No phone layout work.
- **Every derived dimension comes from `computeFrame` / `computeCutList` /
  `planLumber`. No UI or scene code re-derives a dimension.**
- **Wall frame of reference:**
  - the wall lies in plane z = 0, and frames hang in front of it at z ≥ 0
  - the frame back sits at z = 0 and the frame front at z = moulding depth
  - `placement.x` = frame center measured from the wall's left edge
  - `placement.y` = frame center height above the floor
- **Defaults, all editable:**

  | Item | Default |
  |---|---|
  | clearance | 1/16" per side |
  | rabbet auto-depth | ceil-to-1/32(stack + 1/8") |
  | thickness allowance | +1/4" |
  | width allowance | +1/4" per strip |
  | rip kerf | 1/8" |
  | length allowance | +6" |
  | saw kerf | 1/8" |
  | end trim | 1" per end |
  | thin-lip warning | below 1/4" |
  | lumber waste warning | ≥ 1/2" extra thickness |

- **Nominal rough thickness:** 4/4 = 1.0", 5/4 = 1.25", 6/4 = 1.5", 8/4 = 2.0".
- The repo is new. Task 1 runs `git init`. `.gitignore` excludes
  `node_modules`, `dist`, and `*.JPG`/`*.jpg`/`*.HEIC` (client room photos
  carry GPS data and stay out of git).

## Review Focus

1. **Typed garbage in a dimension field** (blank, `abc`, `-2`, `3/4`,
   `23-3/4"`): fractions are accepted. Anything invalid leaves the last good
   value in the model, marks the field invalid, and never puts NaN into the
   calculations. *(Task 1 `parseInches` tests; Task 8 manual check.)*
2. **Impossible moulding** (rabbet width ≥ face width, rabbet depth ≥ depth):
   `computeFrame` returns an `error` warning, and the mesh builder still
   returns a valid mesh without throwing. *(Task 2 test; Task 6 test.)*
3. **A frame larger than the wall, dragged off it, or a wall shrunk under a
   frame:** the placement is clamped so the frame stays on the wall, and is
   centered when the frame is larger than the wall. *(Task 7 `clampPlacement`
   tests.)*
4. **The browser storage limit is reached** (large artwork images): saving
   reports a quota failure in a non-blocking banner, and the project stays
   usable and exportable. *(Task 5 test.)*
5. **Importing a corrupt or foreign JSON file:** a readable error is shown,
   and existing projects are untouched. *(Task 5 test.)*

## Reference Case (used by many tests; hand-worked)

**Inputs:**

| Part | Values |
|---|---|
| Art | 16 × 20, thickness 0.01 |
| Mat | on, reveal 2.5 (bottom 2.5), overlap 0.125, thickness 0.055 |
| Glass | 0.09 |
| Backing | 0.1875 |
| Moulding | face 1.5, depth 0.75, rabbet width 0.375, rabbet depth auto |
| Clearance | 0.0625 |

**Derived:**

| Value | Result |
|---|---|
| stack | 0.3425 |
| rabbetDepth | ceil32(0.4675) = 0.46875 (15/32) |
| frontLip | 0.28125 |
| matWindow | 15.75 × 19.75 |
| sight | 20.75 × 24.75 |
| rabbetOpening | 21.5 × 25.5 |
| package | 21.375 × 25.375 |
| outer | 23.75 × 27.75 |
| matWindowOffset | 2.8125 on all four sides |

**Pieces (long / rabbet / sight):**
- top and bottom: 23.75 / 21.5 / 20.75
- left and right: 27.75 / 25.5 / 24.75

Cut order: top, right, bottom, left.

**Stick span formula:**
`span(L[]) = ΣL + (n−1)·kerf·√2 + 2·endTrim`

The rabbet is cut before the miters, so every piece keeps its short edge on
the rabbet side: pieces do not nest, and each needs its full long point.

- One stick: 103 + 0.53033 + 2 = **105.53033** (shows as `105 17/32"`).
- Two sticks [top, right] and [bottom, left]: each **53.67678**.

**Rabbet cuts:**
- Cut 1 (back face down, outer edge against fence): blade height 0.46875,
  fence to near side of blade 1.125.
- Cut 2: blade height 0.375, fence 0.28125.

**Lumber, 4/4 board (rough 1.0, 6 wide, 96 long, count 1), orientation auto:**
- Face orientation: required thickness 1.0. Strip width 1.75. Strips per
  board = floor((6 + 0.125) / (1.75 + 0.125)) = 3.
- Sticks:
  - full stick rough 111.53 > 96, so it splits
  - [top, right, bottom]: final 77.60355, rough 83.60355, on strip 0
  - [left]: final 29.75, rough 35.75, on strip 1
- Enough.
- Piece positions (from the strip start): strip 0 top 4, right 27.92678,
  bottom 55.85355; strip 1 left 4.
- boardFeet = 1.0 × 1.75 × 119.35355 / 144 = 1.45048.
- Leftover: widthLeft 2.25; stripLengthLeft [12.39645, 60.25].

---

## File Structure

```
index.html                 app shell
vite.config.ts             Vite + Vitest config (jsdom env)
tsconfig.json
package.json
.gitignore
src/
  main.ts                  entry: mounts ui/app
  version.ts               APP_VERSION
  units.ts                 formatInches, formatSize, parseInches, ceil32
  model/types.ts           all shared types
  model/defaults.ts        presets, defaultFrame, defaultProject, NOMINAL_THICKNESS
  model/store.ts           localStorage persistence, import/export
  calc/frameGeometry.ts    computeFrame
  calc/cutList.ts          stickSpan, computeCutList
  calc/lumber.ts           planLumber
  scene/frameMesh.ts       buildMiteredBar, buildFrameGroup
  scene/placement.ts       clampPlacement, placementToWorld
  scene/viewport.ts        Viewport: renderer, scene, wall, frames, views, drag, PNG
  scene/closeup.ts         Closeup: second renderer for the selected frame
  ui/app.ts                layout, header, mode switch, wiring
  ui/fields.ts             inchField, numberField, selectField, colorField helpers
  ui/frameForm.ts          frame parameter form
  ui/lumberForm.ts         boards + allowances form
  ui/projectList.ts        open / new / duplicate / delete / import / export
  ui/derivedPanel.ts       live derived values + warnings
  ui/image.ts              downscaleImage
  ui/shopSheet.ts          renderShopSheet, boardDiagramSvg
  styles.css               app + print styles
tests/
  units.test.ts  frameGeometry.test.ts  cutList.test.ts  lumber.test.ts
  store.test.ts  frameMesh.test.ts  placement.test.ts  shopSheet.test.ts
```

---

### Task 1: Scaffold, units, version

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`,
  `.gitignore`, `src/main.ts`, `src/version.ts`, `src/units.ts`,
  `tests/units.test.ts`

**Interfaces:**
- Produces:
  - `APP_VERSION = '0.1.0'`
  - `formatInches(x: number, opts?: { decimal?: boolean }): string`
  - `formatSize(s: { width: number; height: number }, opts?): string` →
    `'21 3/8" × 25 3/8"'`
  - `parseInches(text: string): number | null`
  - `ceil32(x: number): number`

- [ ] **Step 1: Scaffold.**
  - Run `git init`.
  - Run `npm init -y`.
  - Add dev dependencies: `vite typescript vitest jsdom @types/three`.
  - Add dependency: `three`.
  - Scripts: `dev`, `build` (`tsc --noEmit && vite build`), `test`
    (`vitest run`).
  - `tsconfig`: `strict`, `target ES2022`, `moduleResolution bundler`.
  - In `vite.config.ts`, set `test: { environment: 'jsdom' }`.
  - `index.html`: has `<div id="app">` and loads `src/main.ts`.
  - `.gitignore`: as listed in Global Constraints.

- [ ] **Step 2: Write the failing tests in `tests/units.test.ts`.**

```ts
expect(formatInches(101.03033)).toBe('101 1/32"');
expect(formatInches(0.46875)).toBe('15/32"');
expect(formatInches(23.75)).toBe('23 3/4"');
expect(formatInches(1.125)).toBe('1 1/8"');
expect(formatInches(0.99)).toBe('1"');
expect(formatInches(0)).toBe('0"');
expect(formatInches(23.75, { decimal: true })).toBe('23 3/4" (23.750)');
expect(formatSize({ width: 21.375, height: 25.375 })).toBe('21 3/8" × 25 3/8"');
expect(parseInches('23 3/4')).toBe(23.75);
expect(parseInches('23-3/4"')).toBe(23.75);
expect(parseInches('3/4')).toBe(0.75);
expect(parseInches(' 1.5 ')).toBe(1.5);
expect(parseInches('')).toBeNull();
expect(parseInches('abc')).toBeNull();
expect(parseInches('1/0')).toBeNull();
expect(parseInches('-2')).toBeNull(); // negatives rejected
expect(ceil32(0.4675)).toBe(0.46875);
expect(ceil32(0.40625)).toBe(0.40625); // exact stays put
```

- [ ] **Step 3:** Run `npx vitest run tests/units.test.ts`. Expected: FAIL
  (module not found).
- [ ] **Step 4:** Implement `src/units.ts` and `src/version.ts`.
  - Rounding is to the nearest 1/32, then the fraction is reduced.
  - `ceil32` uses an epsilon of 1e-9, so exact 32nds stay put.
  - `src/main.ts`, for now: render `<h1>Frame Designer v{APP_VERSION}</h1>`.
- [ ] **Step 5:** Run `npx vitest run`. Expected: PASS.
- [ ] **Step 6:** Run `npm run build`. Expected: exits 0.
- [ ] **Step 7: Commit.**
  `git add -A && git commit -m "chore: scaffold app with inch formatting and parsing"`

### Task 2: Types, defaults, `computeFrame`

**Files:**
- Create: `src/model/types.ts`, `src/model/defaults.ts`,
  `src/calc/frameGeometry.ts`, `tests/frameGeometry.test.ts`

**Interfaces:**
- Consumes: `ceil32` (Task 1).
- Produces these types, exactly. All numbers are inches.

```ts
export type WallId = 'main' | 'left' | 'right';
export type ProjectMode = 'room' | 'wall' | 'frame';
export interface Size { width: number; height: number }
export interface FrameSpec {
  id: string; name: string;
  art: { width: number; height: number; thickness: number; imageDataUrl: string | null };
  mat: { enabled: boolean; reveal: number; revealBottom: number; overlap: number; thickness: number; color: string };
  glass: { enabled: boolean; thickness: number };
  backing: { thickness: number };
  moulding: { faceWidth: number; depth: number; rabbetWidth: number; rabbetDepth: number | null; woodTone: string };
  clearance: number;
  placement: { wall: WallId; x: number; y: number };
}
export interface Warning { level: 'error' | 'warn'; code: string; message: string }
export interface FrameDims {
  matWindow: Size | null; sight: Size; rabbetOpening: Size; package: Size; outer: Size;
  stack: number; rabbetDepth: number; frontLip: number;
  matWindowOffset: { left: number; right: number; top: number; bottom: number } | null;
  layers: { glass: number | null; mat: number | null; art: number; backing: number };
  warnings: Warning[];
}
export type Nominal = '4/4' | '5/4' | '6/4' | '8/4' | 'custom';
export interface Board { id: string; label: string; nominal: Nominal; roughThickness: number; width: number; length: number; count: number }
export interface ShopAllowances { thickness: number; widthPerStrip: number; ripKerf: number; length: number; sawKerf: number; endTrim: number }
export type OrientationPref = 'auto' | 'face' | 'edge';
export interface Project {
  schemaVersion: 1; id: string; name: string; mode: ProjectMode; createdAt: string; updatedAt: string;
  wall: { width: number; height: number; color: string };
  frames: FrameSpec[]; selectedFrameId: string | null;
  boards: Board[]; allowances: ShopAllowances; sticks: 1 | 2; orientation: OrientationPref;
  room: null; // Plan 2
}
```

- Also produces:
  - `defaults.ts`:
    - `NOMINAL_THICKNESS`
    - `RABBET_AUTO_EXTRA = 0.125`
    - `THIN_LIP = 0.25`
    - presets `MAT_THICKNESS`, `GLASS_THICKNESS`, `BACKING_THICKNESS`,
      `WOOD_TONES`, `MAT_COLORS`: arrays of `{ label, value }`. Values per
      the spec's preset lists. Wood tones: walnut, white oak, maple, cherry,
      ebonized, white.
    - `defaultFrame(): FrameSpec`: the reference case, with placement
      `{ wall: 'main', x: 60, y: 57 }`.
    - `defaultProject(mode: ProjectMode): Project`: wall 120 × 96 `#ece8e1`,
      one default frame, boards `[]`, the default allowances, `sticks: 1`,
      `orientation: 'auto'`.
  - `computeFrame(spec: FrameSpec): FrameDims`

- [ ] **Step 1: Write the failing tests.**
  - **Reference case:** `computeFrame(defaultFrame())` equals every derived
    value in the Reference Case (use `toBeCloseTo(v, 6)`), and has no
    warnings.
  - **Weighted bottom** (`revealBottom: 3`):
    - `sight.height` 25.25 and `outer.height` 28.25
    - `matWindowOffset.top` 2.8125 and `matWindowOffset.bottom` 3.3125
  - **No mat** (`mat.enabled = false`):
    - `matWindow` and `matWindowOffset` are null; `layers.mat` is null
    - `package` 16 × 20 and `rabbetOpening` 16.125 × 20.125
    - `sight` 15.375 × 19.375 and `outer` 18.375 × 22.375
    - stack 0.2875
  - **No glass:** `layers.glass` is null, stack 0.2525, auto rabbetDepth
    0.40625.
  - **Manual rabbetDepth 0.3** (stack 0.3425): warning code
    `stack-exceeds-rabbet`, level `warn`.
  - **Depth 0.6 with auto rabbet 0.46875:** frontLip 0.13125, warning
    `thin-lip`.
  - **Wide rabbet:**
    - rabbetWidth 0.8 with faceWidth 1.5 gives `wide-rabbet` (`warn`,
      threshold rabbetWidth ≥ faceWidth / 2)
    - rabbetWidth 1.5 gives `rabbet-too-wide` (`error`)
  - **Rabbet too deep:** rabbetDepth 0.75 with depth 0.75 gives
    `rabbet-too-deep` (`error`).
  - **Nonpositive:** art width 0 gives `nonpositive` (`error`), with no NaN
    anywhere in the result.
- [ ] **Step 2:** Run `npx vitest run tests/frameGeometry.test.ts`.
  Expected: FAIL.
- [ ] **Step 3:** Implement `computeFrame` with the formulas below. With no
  mat, the package is the art size:

| Value | With mat | No mat |
|---|---|---|
| package | rabbetOpening − 2c | art |
| rabbetOpening | sight + 2R | package + 2c |
| sight | matWindow + reveals | rabbetOpening − 2R |

  - `matWindowOffset` sides = (R − c) + reveal (bottom uses `revealBottom`).
  - Clamp sizes used downstream to ≥ 0, so there is never NaN.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -am "feat: frame geometry calculation with warnings"`
  (`git add` the new files first.)

### Task 3: Cut list

**Files:**
- Create: `src/calc/cutList.ts`, `tests/cutList.test.ts`

**Interfaces:**
- Consumes: `FrameSpec`, `FrameDims`, `ShopAllowances` (Task 2).
- Produces:

```ts
export type PieceName = 'top' | 'right' | 'bottom' | 'left';
export interface PieceCut { name: PieceName; longPoint: number; atRabbet: number; atSight: number }
export interface StickPlan { pieces: PieceName[]; length: number }
export interface RabbetCut { step: 1 | 2; setup: string; bladeHeight: number; fenceToNearSideOfBlade: number }
export interface CutList { faceWidth: number; depth: number; pieces: PieceCut[]; sticks: StickPlan[]; rabbetCuts: [RabbetCut, RabbetCut] }
export function stickSpan(longPoints: number[], sawKerf: number, endTrim: number): number;
export function computeCutList(spec: FrameSpec, dims: FrameDims, allow: ShopAllowances, sticks: 1 | 2): CutList;
```

- [ ] **Step 1: Write the failing tests** (reference case):
  - **Pieces:** `pieces` are in the order top, right, bottom, left, with the
    long / rabbet / sight values from the Reference Case.
  - **`stickSpan`:**
    - `stickSpan([23.75,27.75,23.75,27.75],0.125,1)` ≈ 105.53033
    - `stickSpan([27.75],0.125,1)` = 29.75
  - **One stick** (`sticks=1`): one stick of 105.53033.
  - **Two sticks** (`sticks=2`): `[['top','right'],['bottom','left']]`, each
    53.67678.
  - **Rabbet cuts:** as in the Reference Case.
    - `setup` strings: cut 1 `'Back face down (front up), outer edge against fence'`; cut 2
      `'On inner edge, front face against fence'`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement using the span formula from the Reference Case.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat: cut list with stick lengths and rabbet setup`

### Task 4: Lumber planner

**Files:**
- Create: `src/calc/lumber.ts`, `tests/lumber.test.ts`

**Interfaces:**
- Consumes: `CutList`, `stickSpan` (Task 3); `Board`, `ShopAllowances`,
  `OrientationPref` (Task 2).
- Produces:

```ts
export type Orientation = 'face' | 'edge';
export interface PiecePosition { name: PieceName; start: number; longPoint: number }
export interface PlannedStick {
  boardId: string; boardCopy: number; strip: number; pieces: PieceName[]; finalLength: number; roughLength: number;
  offset: number;                   // start of the stick's rough blank along its strip
  piecePositions: PiecePosition[];  // from the strip start: half the length allowance, end trim, then pieces kerf·√2 apart
}
export interface Leftover { boardId: string; boardCopy: number; widthLeft: number; stripLengthLeft: number[] }
export interface LumberPlan {
  enough: boolean; orientation: Orientation | null; requiredThickness: number; stripWidth: number;
  sticks: PlannedStick[]; shortfall: string[]; warnings: string[]; boardFeet: number; leftovers: Leftover[];
}
export function planLumber(cut: CutList, boards: Board[], allow: ShopAllowances, pref: OrientationPref, sticks: 1 | 2): LumberPlan;
```

- **The algorithm**, not fixed by the tests alone:

```
for each orientation to try (pref='auto' → ['face','edge'], else [pref]):
  requiredThickness = (face ? depth : faceWidth) + allow.thickness
  stripWidth        = (face ? faceWidth : depth) + allow.widthPerStrip
  usable boards = boards with roughThickness >= requiredThickness - 1e-9
  strips = for each usable board, each copy 0..count-1,
           floor((width + ripKerf) / (stripWidth + ripKerf)) strips of `length`,
           ordered: board order, copy, strip index
  pack pieces in cut order (top,right,bottom,left); if sticks===2, force a break after 'right':
    current group = []; for each piece: if roughLen(group+piece) fits the first strip
    (first-fit by remaining length) that can hold it, extend; else close group, start new.
    roughLen(group) = stickSpan(group long points, sawKerf, endTrim) + allow.length
    a group is placed on the first strip whose remaining length >= roughLen (first-fit)
  if any single piece cannot fit on any strip → shortfall
choose: the orientation whose plan is enough; if both, least Σ(roughThickness − requiredThickness)
over used sticks; tie → 'face'. If none enough, return the 'face' attempt (or the only one) with enough=false.
```

- **Shortfall messages**, with exact copy:
  - `No board is thick enough: need ${formatInches(t)} rough for this orientation.`
  - `The ${piece} piece needs a ${formatInches(len)} strip; longest available is ${formatInches(max)}.`
  - `Not enough strips: ${n} more needed.`
- **Waste warning:** when `roughThickness − requiredThickness ≥ 0.5` on a used
  board:
  `${label} is ${formatInches(extra)} thicker than needed — consider resawing or thinner stock.`

- [ ] **Step 1: Write the failing tests.**
  - **Reference 4/4 case:** matches every Lumber value in the Reference Case:
    orientation `'face'`, sticks, boardFeet, leftovers.
  - **8/4 board** (rough 2.0, 6 × 96), `pref` auto:
    - orientation `'edge'` (required thickness 1.75, strip width 1.0)
    - no waste warning
  - **8/4 board, `pref` `'face'`:** enough, with one waste warning mentioning
    `1"`.
  - **4/4 board, 6 × 24:** `enough=false`, with a shortfall containing
    `'top piece needs'` (top is first in cut order and needs 31 3/4" rough).
  - **Frame depth 1.25 on 4/4 only:** `enough=false`, with a shortfall
    starting `'No board is thick enough'`.
  - **`sticks=2` on 4/4 6 × 96:** two sticks, rough 59.67678 each, on strips 0
    and 1.
  - **Board with `count: 2`,** 3 wide × 60 long (one strip each, 1.875 needed per strip): [top, right] on copy 0, [bottom, left] on copy 1; enough.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat: lumber planner checks owner boards`

### Task 5: Project store

**Files:**
- Create: `src/model/store.ts`, `tests/store.test.ts`

**Interfaces:**
- Consumes: `Project`, `defaultProject` (Task 2).
- Produces:

```ts
export type SaveResult = { ok: true } | { ok: false; reason: 'quota' | 'unknown' };
export interface ProjectSummary { id: string; name: string; mode: ProjectMode; updatedAt: string }
export function createStore(storage: Storage): {
  list(): ProjectSummary[];               // newest first
  load(id: string): Project | null;
  save(p: Project): SaveResult;           // sets updatedAt
  remove(id: string): void;
  duplicate(id: string): Project;         // new id, name + ' (copy)'
};
export function exportProject(p: Project): string;        // JSON, includes appVersion
export function importProject(json: string): Project;     // throws Error with readable message; assigns a new id
```

- **Storage keys:**
  - `fd:index`: JSON array of summaries
  - `fd:project:<id>`: the project

- [ ] **Step 1: Write the failing tests.**
  - **Round trip:** save → list → load.
  - **Order:** `list()` is newest first.
  - **Duplicate:** gets a new id and `' (copy)'`.
  - **Remove:** clears both keys.
  - **Quota:** a `Storage` stub whose `setItem` throws
    `new DOMException('full','QuotaExceededError')` makes `save` return
    `{ ok:false, reason:'quota' }`, and the previously saved version is still
    loadable.
  - **Bad JSON:** `importProject('not json')` throws `/not a valid project file/i`.
  - **Wrong shape:** `importProject('{"schemaVersion":99}')` throws
    `/unsupported|not a valid/i`.
  - **Import round trip:** `importProject(exportProject(p))` deep-equals `p`,
    except for `id`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. `importProject` checks that `schemaVersion === 1`
  and that `frames` is an array, `wall` is an object, and `mode` is in the
  allowed set.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat: project persistence, import and export`

### Task 6: Frame 3D geometry

**Files:**
- Create: `src/scene/frameMesh.ts`, `tests/frameMesh.test.ts`

**Interfaces:**
- Consumes: `FrameSpec`, `FrameDims` (Task 2).
- Produces:
  - `buildMiteredBar(profile: [number, number][], outerLength: number): THREE.BufferGeometry`
  - `mouldingProfile(faceWidth, depth, rabbetWidth, rabbetDepth): [number, number][]`
  - `buildFrameGroup(spec: FrameSpec, dims: FrameDims, opts?: { explode?: number }): THREE.Group`

**Geometry details:**
- **Bar local frame:**
  - x runs along the length, centered
  - y = u = inward distance from the outer edge (0 … F)
  - z = depth (0 = back … D)
- **Miter rule:** a profile vertex at inward distance u has end positions
  x = ±(L/2 − u). That gives exact 45° miters with no CSG.
- **Profile polygon** (u, z): `(0,0) (F−R,0) (F−R,Rd) (F,Rd) (F,D) (0,D)`.
  The notch is the rabbet at the inner-back corner.
- **Faces:**
  - side quads, one per profile edge
  - two end caps, triangulated with `THREE.ShapeUtils.triangulateShape` in
    (u, z) space
  - call `computeVertexNormals` on non-indexed geometry, for the flat-shaded
    low-poly look
- **Group:** contains `bar-top`, `bar-right`, `bar-bottom`, `bar-left`, each
  rotated and positioned so the outer frame is centered on x/y = 0.
- **Layers in the rabbet, from the front lip backward** (z downward from
  rabbetDepth):
  - `glass`: box, `MeshPhysicalMaterial` with transmission 0.9 and roughness
    0.05, opacity fallback
  - `mat`: a package-sized slab with a matWindow hole, plus a 45° bevel ring
    in a lighter core color, with the window placed per `matWindowOffset`
  - `art`: a plane with the image texture, or a placeholder color `#b9b2a7`
  - `backing`: box
- `explode` (inches) offsets each layer back along +z from the previous one,
  for the close-up exploded view.
- Invalid moulding (R ≥ F or Rd ≥ D): clamp R to 0.9F and Rd to 0.9D for
  display only. Never throw.

- [ ] **Step 1: Write the failing tests** (node/jsdom; no WebGL needed):
  - **Bar:** `buildMiteredBar(mouldingProfile(1.5,0.75,0.375,0.46875), 23.75)`
    has bbox x ±11.875, y [0,1.5], z [0,0.75].
  - **Inner miter:** every vertex with y ≈ 1.5 has |x| ≈ 10.375.
  - **Group:** `buildFrameGroup(defaultFrame(), computeFrame(defaultFrame()))`
    - has bbox ≈ 23.75 × 27.75 × 0.75, centered at x = y = 0
    - has children named `glass`, `mat`, `art`, `backing`
    - `glass` front face z ≈ 0.46875
  - **Optional layers:** with `glass.enabled=false` there is no `glass`
    child; with the mat disabled there is no `mat` child.
  - **Invalid moulding:** rabbetWidth 1.5 = faceWidth doesn't throw, and the
    bbox is still finite.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat: mitered 3D frame model with material stack`

### Task 7: Placement and viewport

**Files:**
- Create: `src/scene/placement.ts`, `src/scene/viewport.ts`,
  `tests/placement.test.ts`

**Interfaces:**
- Consumes: `buildFrameGroup` (Task 6); `Project`, `FrameSpec`, `FrameDims`
  (Task 2).
- Produces:

```ts
export function clampPlacement(p: { x: number; y: number }, outer: Size, wall: Size): { x: number; y: number };
export function placementToWorld(p: { x: number; y: number }, wall: Size): THREE.Vector3; // (x − W/2, y, 0)
export type ViewName = 'front' | 'angle' | 'orbit';
export class Viewport {
  constructor(container: HTMLElement);
  update(project: Project, dimsById: Map<string, FrameDims>): void;   // rebuilds changed frames only
  setView(v: ViewName): void;
  onSelect: (frameId: string) => void;
  onMove: (frameId: string, p: { x: number; y: number }) => void;     // already clamped
  exportPng(): string;                                                 // data URL
  dispose(): void;
}
```

**Viewport details:**
- **Wall mode:**
  - wall plane W × H at z = 0 in the wall color, plus a floor plane (warm
    gray, 2W deep) with a baseboard strip 4" tall
  - ambient light plus a directional light from upper-left-front with soft
    shadows; frames cast onto the wall
- **Frame mode:** no wall. A neutral backdrop gradient, the selected frame
  only, at the origin, with the camera framing it.
- **Views:**
  - `front`: camera on the axis, distance so the wall (or frame) fills 85%
  - `angle`: 35° yaw, 10° pitch
  - `orbit`: enables `OrbitControls`
  - view changes tween over 400 ms
- **Interaction:**
  - click a frame to select it; a selection outline goes around it
  - in wall mode, drag a frame: raycast onto the z = 0 plane →
    `clampPlacement` → `onMove`
- `preserveDrawingBuffer: true`, for `exportPng`.

- [ ] **Step 1: Write the failing tests** (`placement.test.ts`):
  - **Normal:** `clampPlacement({x:60,y:57},{width:23.75,height:27.75},{width:120,height:96})`
    returns `{60,57}`.
  - **Past the left edge:** `{x:5,...}` → x = 11.875.
  - **Past the top:** `{y:95}` → y = 96 − 13.875 = 82.125.
  - **Frame wider than the wall** (outer 130 wide on a 120 wall): x = 60,
    centered.
  - **World position:** `placementToWorld({x:60,y:57},{width:120,height:96})`
    equals (0,57,0).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement `placement.ts`, then `Viewport`.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5: Commit.** `feat: 3D viewport with plain wall, frame-only mode, views and dragging`

### Task 8: App UI

**Files:**
- Create: `src/ui/app.ts`, `src/ui/fields.ts`, `src/ui/frameForm.ts`,
  `src/ui/lumberForm.ts`, `src/ui/projectList.ts`, `src/ui/derivedPanel.ts`,
  `src/ui/image.ts`, `src/scene/closeup.ts`, `src/styles.css`
- Modify: `src/main.ts` (mount the app)

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `mountApp(root: HTMLElement): void`
  - `downscaleImage(file: File, maxPx = 1024): Promise<string>` (JPEG, quality
    0.85)
  - `inchField(label: string, value: number, onValid: (n: number) => void): HTMLElement`
    - parses with `parseInches`
    - on invalid input: adds class `invalid` and does not call `onValid`
    - displays `formatInches`
  - `Closeup`: `new Closeup(container)`, `.show(spec, dims)`,
    `.setView('front' | 'corner' | 'section' | 'exploded')`
    - `section` uses a clipping plane through x = 0 to show the profile and
      the stack
    - `exploded` uses `buildFrameGroup(..., { explode: 0.75 })`

**Layout:**
- **Header:** project name (editable), mode switch (Frame only / Plain wall;
  Room photo is shown disabled with the tooltip "Coming in a later version"),
  Projects, Export PNG, Shop sheet, and `v0.1.0`.
- **Left panel, collapsible sections:**
  - Frames: list, add, delete, rename
  - Artwork: W, H, thickness, image upload/clear
  - Mat: on/off, reveal, bottom reveal, overlap, thickness preset/custom,
    color
  - Glass: on/off, thickness preset/custom
  - Backing: preset/custom
  - Moulding: face width, depth, rabbet width, rabbet depth with an "Auto"
    checkbox, wood tone
  - Fitting: clearance
  - Placement: center from the left, center height; wall mode only
  - Wall: width, height, color; wall mode only
- **Center:** the viewport, with view buttons Front / Angle / Orbit.
- **Right panel:**
  - Close-up, with buttons Front / Corner / Section / Exploded
  - Derived values: outer, sight, rabbet opening, package, stack, rabbet
    depth, front lip
  - Warnings: errors in red, warnings in amber

**State flow:**
1. Every edit mutates the in-memory `Project`.
2. It calls `computeFrame` for each frame, then `viewport.update` and the
   panels.
3. A save is debounced at 500 ms.
4. A quota failure shows a non-blocking banner: "Couldn't save to this
   browser (storage full). Export the project to keep a copy."

**Projects dialog:** list (newest first), New (asks for the mode), Open,
Duplicate, Delete (with confirm), Import file, Export file. On first launch,
create a "Untitled frame" project in wall mode.

- [ ] **Step 1:** Implement the files above.
- [ ] **Step 2:** Run `npm run build`. Expected: exits 0. Run
  `npx vitest run`. Expected: all PASS.
- [ ] **Step 3: Manual check in the browser** (`npm run dev`), with the
  default project:
  - The derived panel shows outer `23 3/4" × 27 3/4"` and package
    `21 3/8" × 25 3/8"`.
  - Typing `abc` into face width marks the field red and changes nothing.
  - Typing `1 3/4` updates the outer size to `24 1/4" × 28 1/4"`.
  - Dragging the frame past the wall edge stops at the edge.
  - Reload: the edits persist.
  - Uploading a JPEG artwork shows it in the frame.
  - Section view shows the rabbet notch and the layers.
- [ ] **Step 4: Commit.** `feat: frame designer UI with projects, close-up and live derived values`

### Task 9: Shop sheet

**Files:**
- Create: `src/ui/shopSheet.ts`, `tests/shopSheet.test.ts`
- Modify: `src/ui/app.ts` (Shop sheet button opens it), `src/ui/lumberForm.ts`
  (shown inside the sheet view), `src/styles.css` (`@media print` hides the
  app chrome and shows only `.shop-sheet`)

**Interfaces:**
- Consumes: `computeFrame`, `computeCutList`, `planLumber`, `formatInches`,
  `formatSize`, `APP_VERSION`.
- Produces:
  - `renderShopSheet(project: Project, frame: FrameSpec, dims: FrameDims, cut: CutList, lumber: LumberPlan): HTMLElement`
  - `boardDiagramSvg(board: Board, copy: number, plan: LumberPlan): string`
    - schematic, drawn only from `piecePositions`: length to scale, each used
      strip a fixed-height row, unused width a hatched row, pieces as
      trapezoids with every short edge on the rabbet side, labels (piece name
      and long point) at 9 pt or more when printed
    - each piece is `<polygon data-piece="top|right|bottom|left">`

**Sheet sections, in order** (headings exactly as below):
- **1 Rough stock:**
  - the lumber form (boards, allowances, orientation, 1 or 2 sticks)
  - the verdict line, exactly `Enough lumber` or `Not enough lumber`, plus
    the shortfall list
  - warnings
  - one board diagram per used board copy
  - board feet and leftovers
- **2 Milled stick:** final face width × depth. When the boards place the
  sticks: the planned sticks (board, strip, final and rough length, pieces),
  with the ideal continuous stick as a note. With no boards: the ideal
  stick(s) from `cut.sticks`.
- **3 Rabbet (table saw):** both cuts, with setup, blade height, and fence
  distance; the note "Verify both settings on a test piece before cutting
  your stock."
- **4 Miters:** a table of each piece by long point, at rabbet, and at sight;
  the cut order.
- **5 Package:**
  - glass, backing, and mat outer cut size
  - mat window size and offsets (top, bottom, sides)
  - stack and rabbet depth
- **6 Summary:** outer size, sight opening, rabbet width × depth.
- **Footer:** project name, frame name, date, `Frame Designer v0.1.0`.

All values use `formatInches(..., { decimal: true })`.

- [ ] **Step 1: Write the failing test.** Render the reference project with a
  4/4 6 × 96 board. The sheet's `textContent` contains each of:
  - `105 17/32"`, `15/32"`, `1 1/8"`, `9/32"`
  - `21 3/8"`, `25 3/8"`
  - `Enough lumber`, `v0.1.0`

  Also, `boardDiagramSvg(board, 0, plan)` contains 4 `data-piece=`
  occurrences.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement and wire it into the app. The Print button calls
  `window.print()`.
- [ ] **Step 4:** Run `npx vitest run` and `npm run build`. Expected: all
  PASS, exits 0.
- [ ] **Step 5: Commit.** `feat: printable shop sheet with lumber check and board diagrams`

### Task 10: End-to-end verification

**Files:**
- Create: `.claude/launch.json` (`npm run dev`, port 5173)

- [ ] **Step 1:** Run `npx vitest run` and `npm run build`. Expected: all
  tests pass, and the build exits 0.
- [ ] **Step 2:** Start the dev server through the preview tool and walk
  through the following:
  1. A new **Frame only** project.
  2. Set up the reference case.
  3. Check the close-up section view.
  4. Switch to **Plain wall** and drag the frame.
  5. Export a PNG.
  6. Open the shop sheet.
  7. Add the 4/4 6 × 96 board. Confirm `Enough lumber` and two sticks:
     [top, right, bottom] and [left].
  8. Change the board to 8/4. Confirm edge orientation.
  9. Print preview shows only the sheet.
  10. Export the project file, delete the project, and import it again.

  Take screenshots of the wall view, the close-up section, and the shop sheet.
- [ ] **Step 3:** Fix anything found. Each fix gets a test where the bug is in
  the `calc`/`model` code.
- [ ] **Step 4: Commit.** `chore: launch config and verification fixes`
