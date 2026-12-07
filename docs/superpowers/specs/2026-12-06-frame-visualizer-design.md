# Frame Designer — Design

Date: 2026-12-06
Status: Approved 2026-12-06

## Intent

The owner builds custom wood picture frames from rough lumber. They need one
tool that does two jobs:

1. **Sell the design.** It shows a client how a finished frame will look, at
   true scale, either in their actual room (a photo of a corner), on a plain
   wall, or as the frame and artwork alone.
2. **Drive the shop work.** Once the design is final, it produces the numbers
   the owner needs to go from rough boards to an assembled frame:
   - rough stock
   - milled dimensions
   - rabbet table-saw setup
   - miter lengths
   - glass, mat and backing cut sizes

The frame model is built from the real material stack (glass, mat, artwork,
backing), so what the client sees and what gets milled are the same object.

Success looks like this: the owner and client settle on a design together, and
the owner prints a shop sheet and mills the frame from it without
recalculating anything by hand.

## Goals

### Three ways to start a project

1. **Room photo.** Load a photo of a room corner (two walls) and calibrate it
   with real wall measurements. Frames hang on either wall at true scale in a
   simple 3D corner, with the photo mapped onto the walls.
2. **Plain wall.** There is no space photo. A default flat wall appears with
   an editable wall width and height, defaulting to 120" × 96". Wall color is
   adjustable. Frames hang on it at true scale.
3. **Frame only.** The frame and artwork on their own, with no wall, for
   mocking up the frame against the piece.

All three modes share the same frame designer and the same shop sheet. The
artwork image is optional in every mode. Upload a photo of the piece, or a
neutral placeholder is shown.

### Frame designer (per frame; a project may hold several frames)

**Artwork**
- Width × height.
- Thickness. Nominal, with defaults by type: photo print 0.01", canvas/board
  as entered.
- Optional image.

**Mat**
- Visible reveal: the mat you see between the art and the frame's inner edge.
  It can be uniform, or have a weighted bottom.
- Mat overlap onto the art. Default 1/8" per side; 0 for a float.
- Thickness. Presets: 4-ply 0.055", 8-ply 0.11", custom.
- Color.
- "No mat" option.

**Glass**
- Thickness. Presets: 2 mm / 0.079", 3/32" / 0.09", 1/8", acrylic, custom.
- "No glass" option.

**Backing**
- Thickness. Presets: foam core 3/16", 1/8" hardboard, custom.

**Moulding (the wood)**
- Face width: seen from the front.
- Overall depth: thickness, front to back.
- Rabbet width: how far the package tucks under the face.
- Rabbet depth: defaults to the stack thickness plus a small allowance. The
  owner can override it.
- Wood tone preset.

**Fitting**
- Clearance between the package and the rabbet. Default 1/16" per side.

### Derived values, shown live

| Value | How it's computed |
|---|---|
| Mat window | art − 2 × overlap |
| Sight opening (frame inner edge, front) | mat window + 2 × reveal (bottom may differ) |
| Rabbet opening (frame inside size, back) | sight opening + 2 × rabbet width |
| Package cut size (glass, mat outer, backing) | rabbet opening − 2 × clearance |
| Outer frame size | sight opening + 2 × face width |
| Stack thickness | glass + mat + art + backing |

**Warnings:**
- The stack is deeper than the rabbet.
- The front lip is thin: depth − rabbet depth < 1/4".
- The rabbet width is wide relative to the face width.
- Any dimension is ≤ 0.

### 3D model

- Real moulding profile: a rectangle with the rabbet notch. It runs along
  each side with 45° miters.
- Glass, mat with a beveled window, artwork, and backing are modeled as
  layers in the rabbet.
- A cross-section / exploded view shows the stack, for checking the rabbet
  fit.
- Low-poly, flat-shaded wood tones. No grain textures or glass reflections.

### Views

- **Room-photo mode:**
  - photo view: the original camera angle, with frames rendered into the photo
    and tucked behind foreground objects
  - straight-on view of each wall
  - corner view at an angle
  - free orbit
- **Plain-wall mode:** straight-on view, angled view, and orbit.
- **All modes:** a close-up panel of the selected frame (front, corner angle,
  profile/section).

### Shop sheet (printable)

The steps follow the owner's process: rough boards cut oversize → jointer,
planer and table saw to final dimensions → rabbet on the table saw → miter
last → assemble.

1. **Rough stock: check against the lumber you have** (owner's decision)

   The owner keeps lots of lumber on hand, mostly 4/4, 6/4 and 8/4. So
   instead of recommending a thickness, the app checks whether the boards you
   pick will yield the frame.

   **You enter one or more boards.** For each one:
   - a label, such as "walnut #3"
   - its nominal thickness (4/4, 5/4, 6/4, 8/4 or custom), with an editable
     actual rough thickness defaulting to 1", 1.25", 1.5" or 2"
   - its rough width and length
   - a count, for a set of similar boards

   **Milling allowances**, editable. Defaults:
   - +1/4" on thickness
   - +1/4" on width per strip, plus the rip kerf
   - +6" on length

   **The app reports:**
   - **Thickness fit:** whether the frame's depth can be milled from the
     board, given its rough thickness and the allowance. It checks both
     orientations: frame face on the board's face, or frame face on the
     board's edge, which suits a deep frame from 8/4 (builder's call). It
     flags waste, such as using 8/4 for a 3/4"-deep frame.
   - **Strips:** how many strips rip from each board's width.
   - **Length:**
     - whether the four pieces fit in one continuous stick, so the grain
       wraps the frame
     - if not, how they split across strips and boards, preferring to keep
       pieces in sequence
   - **Diagram:** each board with its strips and pieces laid out: length to
     scale, one fixed-height row per strip, unused width hatched.
   - **Verdict:** enough or not enough. If not, what's short.
   - **Totals:** board feet used, and what's left over (width and length) for
     the next project.
2. **Milled stick**
   - Final face width × depth × length.
   - The four pieces are cut in sequence from one stick so the grain wraps
     the frame. An option splits it into two sticks. When the boards can't
     hold the ideal stick, this section lists the sticks as the board plan
     places them and notes the ideal continuous stick.
   - The rabbet is cut before the miters, so every piece keeps its short
     (inner) edge on the stick's rabbet side. Pieces cannot nest as
     alternating trapezoids.
   - Stick length = Σ long-point lengths + (pieces − 1) × kerf × √2
     + 2 × end trim. Defaults: kerf 1/8", end trim 1" per end.
3. **Rabbet: two table-saw cuts.** Waste falls on the side away from the fence.
   - Cut 1, back face down (front up), outer edge on the fence: blade
     height = rabbet depth; fence to near side of blade = face width − rabbet
     width.
   - Cut 2, on the inner edge, front face on the fence: blade height = rabbet
     width; fence to near side of blade = depth − rabbet depth.
   - Note on the sheet: "verify on a test piece."
4. **Miters**
   - For each piece (top, bottom, left, right), lengths measured at the long
     point (outer), at the rabbet, and at the sight edge.
   - Cut order along the stick.
5. **Package**
   - Glass, backing, and mat outer cut size.
   - Mat window size and position, including the weighted bottom offset.
6. **Summary**
   - Outer frame size, sight opening, rabbet dimensions, and stack thickness.

On-screen and printed formatting:
- Dimensions are shown as fractions to the nearest 1/32", with the decimal
  alongside.
- The sheet prints cleanly to paper or PDF from the browser.
- The sheet carries the project name, date, and app version.

### Data

- A project contains:
  - its mode
  - an optional room photo with calibration and occlusion mask
  - wall dimensions
  - the frames with all their parameters
  - shop allowances
- Projects auto-save to browser storage. A project list lets you open,
  duplicate, or delete projects.
- Export/import a project file for backup or moving between computers.
- Export the current view as PNG.

## Non-goals

- Phones. This is a laptop/desktop browser tool for now (owner's decision).
- Reconstructing furniture in 3D. In off-angle room views, objects in front of
  the walls appear painted flat onto them.
- Rooms beyond a single corner.
- Decorative moulding profiles (coves, chamfers, beads) for now. The profile is
  square with a rabbet, which matches milling to square dimensions. (Builder's
  call: easy to add later.)
- Corner joinery beyond a plain miter, such as splines or keys. (Builder's
  call.)
- Pricing, accounts, servers.

## Anti-goals

- **Wrong scale or wrong shop numbers.** A shop sheet that's off by 1/8" ruins
  stock. Every derived dimension must come from one shared calculation, which
  feeds both the 3D model and the sheet, and is unit-tested.
- **Room-photo setup so fiddly** it can't be done in a few minutes beside a
  client.

## Constraints

- Photos come from an iPhone and may be ultra-wide (0.5×). The sample
  `IMG_6809.JPG` (4032×3024) is ultra-wide. Its lines look straight, so the app
  does no lens correction of its own.
- In real photos, wall corners are often out of frame or hidden. In the
  sample, the right wall runs off the right edge, and the floor line is mostly
  hidden behind the table.
- Sample room: both walls are 92.5" tall, the left wall is 144" wide, and the
  right wall is 94" wide.

## Approaches considered (for the room view)

- **A. Rebuild the corner in 3D from the photo (chosen).** The photo is mapped
  onto a calibrated, true-scale 3D corner. It gives real 3D frames, multiple
  views, and the photo-angle view.
- **B. 2D perspective overlay on the photo only.** It has no other angles. It
  survives inside A as the photo view.
- **C. Plain 3D room with no photo.** It loses the client's actual space. It
  survives as plain-wall mode, for when there is no photo.

## How the room-photo mode works

### Calibration

Calibration uses lines, not corner points, because corners are often hidden or
out of frame. Eyeballed corner points would silently produce a wrong scale.

1. Load a photo. Enter the wall height, left wall width, and right wall width.
2. Drag line segments onto any visible stretch of:
   - the left wall's ceiling line
   - the left wall's floor line (where the baseboard meets the floor)
   - the right wall's ceiling line
   - the right wall's floor line (where the baseboard meets the floor)

   At least three are required. A fourth refines the result. A magnifier
   loupe helps with placement.
3. Math:
   - Each wall's lines meet at a horizontal vanishing point. Two perpendicular
     walls give focal length and rotation, assuming square pixels and the
     principal point at the image center.
   - The vertical direction follows from the two wall directions. The corner
     edge is the vertical through the ceiling-line intersection, and its
     bottom meets the floor line.
   - The known height sets scale. Widths only set where each wall ends, so
     they can never skew the scale.
   - The result is a full camera in room inches. With four lines, refine by
     least squares.
4. Live check:
   - Full wall outlines are drawn on the photo. A visible far end should line
     up. In the sample, the left wall's 144" end should meet the stair
     opening.
   - Straight-on, un-skewed wall previews update live.
   - Parts of a wall outside the photo render as a neutral wall color.
5. Accuracy target: within about 1" across a wall.

### Foreground detection (owner asked for automatic)

- Run a monocular depth model in the browser (Depth Anything small, via
  transformers.js) once per photo.
- Fit its relative depth to the calibrated wall depth on clearly-wall pixels.
  Pixels noticeably closer than the wall become the occlusion mask.
- In the photo view, the mask is composited over the frames, so frames sit
  behind the table, chairs and chandelier.
- An add/erase brush fixes mistakes at edges such as chair legs and chandelier
  rods.
- The model (tens of MB) downloads from the Hugging Face CDN on first use and
  is cached. If the download fails, everything else still works: frames draw
  on top, and the brush works by hand.

## Tech (builder's calls)

- Vite + Three.js + TypeScript. No UI framework.
- Run locally with `npm run dev`. Static hosting is possible later.
- Inches everywhere.
- One pure module computes every frame dimension and shop value. It is
  unit-tested with Vitest against hand-worked examples.
- Versioned starting at 0.1.0. The version is shown in the UI and on the shop
  sheet.

## Left to the builder

- UI layout and visual style.
- Exact color and wood-tone presets.
- Cross-section view styling.
