import type { Pt, RoomLineId, RoomSetup, Segment } from '../model/types';
import { ROOM_LINE_IDS } from '../model/room';
import { projectSegment, solveProjectRoom, type SolveResult } from '../calc/calibration';
import type { RoomWall } from '../calc/roomGeometry';
import { unwarpWall, type RGBAImage } from '../calc/unwarp';
import { formatInches } from '../units';
import { button, el, inchField, numberField, openOverlay, typedSlot } from './fields';
import {
  drawLines, drawLoupe, drawOutlines, drawHandles, fitRect, hitHandle, loupeRect, toCanvas, toPhoto,
  wallEdges, LINE_COLORS, type Fit,
} from './calibratorDraw';

export interface CalibratorDeps {
  room: RoomSetup;                 // mutated in place
  photo: HTMLCanvasElement;        // the decoded stored photo
  onChange: () => void;            // autosave + re-render behind the overlay
  /** The lens value read from the photo's EXIF; defaults to room.focal35 at open. */
  photoFocal35?: number | null;
}

export const LINE_NAMES: Record<RoomLineId, string> = {
  leftCeiling: 'Left wall · ceiling',
  leftFloor: 'Left wall · floor',
  rightCeiling: 'Right wall · ceiling',
  rightFloor: 'Right wall · floor',
};

const INSTRUCTION =
  'Drag along any straight stretch of each line: where the wall meets the ceiling, and where the baseboard meets the floor ' +
  '(its bottom edge, not its top). Both ceiling lines and one floor line are required; the fourth improves accuracy.';
const HIT_RADIUS = 10;     // canvas px
const MIN_LENGTH = 10;     // photo px
const LOUPE_SIZE = 160;    // canvas px
const LOUPE_ZOOM = 4;
const PREVIEW_PX_PER_IN = 2;
const PREVIEW_DELAY = 150; // ms
const OUTSIDE: [number, number, number] = [226, 221, 213];

type Drag = { id: RoomLineId; end: 0 | 1; offset: Pt; before: Segment | undefined; isNew: boolean };

let current: { overlay: HTMLElement; close: () => void } | null = null;

const mm = (v: number) => `${Math.round(v * 10) / 10} mm`;
const isField = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;
const segLength = (s: Segment) => Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y);

export function openCalibrator(deps: CalibratorDeps): () => void {
  if (current?.overlay.isConnected) return current.close;
  const { room, photo } = deps;
  const photoFocal = deps.photoFocal35 === undefined ? room.focal35 : deps.photoFocal35;
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  let selected: RoomLineId = ROOM_LINE_IDS.find((id) => !room.lines[id]) ?? ROOM_LINE_IDS[0];
  let solve: SolveResult = solveProjectRoom(room);
  let drag: Drag | null = null;
  let pointerCss: Pt | null = null;
  let fit: Fit = { scale: 1, ox: 0, oy: 0 };
  let pixels: RGBAImage | null | undefined; // undefined = not read yet
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  let closed = false;

  // ---- layout ----
  const overlay = el('div', 'calibrator-overlay');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Calibrate room photo');
  const side = el('div', 'cal-side');
  const stage = el('div', 'cal-stage');
  const canvas = el('canvas', 'cal-canvas');
  canvas.setAttribute('aria-label', 'Room photo: drag along the ceiling and floor lines');
  stage.append(canvas);

  const list = el('ul', 'cal-lines');
  const rows = new Map<RoomLineId, { li: HTMLLIElement; state: HTMLElement; clear: HTMLButtonElement; pick: HTMLButtonElement }>();
  for (const id of ROOM_LINE_IDS) {
    const li = el('li', 'cal-line');
    li.dataset.line = id;
    const pick = el('button', 'cal-line-pick');
    pick.type = 'button';
    const chip = el('span', 'cal-chip');
    chip.style.background = LINE_COLORS[id];
    const state = el('span', 'cal-line-state');
    pick.append(chip, el('span', 'cal-line-name', LINE_NAMES[id]), state);
    const clear = button('Clear', () => {
      delete room.lines[id];
      selected = id;
      changed();
    }, 'btn btn-quiet cal-line-clear');
    clear.addEventListener('click', (e) => e.stopPropagation());
    li.addEventListener('click', () => { selected = id; refreshRows(); scheduleDraw(); });
    li.append(pick, clear);
    list.append(li);
    rows.set(id, { li, state, clear, pick });
  }

  const dims = el('div', 'cal-fields');
  const num = (key: 'wallHeight' | 'leftWidth' | 'rightWidth') => (v: number) => { room[key] = v; changed(); };
  // Commit on Enter/blur: each commit re-clamps every frame's placement to the wall, so half-typed values must not count.
  const opts = { positive: true, commit: 'change' } as const;
  dims.append(
    inchField('Wall height (floor to ceiling)', room.wallHeight, num('wallHeight'), { ...opts, typed: typedSlot(room, 'wallHeight') }),
    inchField('Left wall width', room.leftWidth, num('leftWidth'), { ...opts, typed: typedSlot(room, 'leftWidth') }),
    inchField('Right wall width', room.rightWidth, num('rightWidth'), { ...opts, typed: typedSlot(room, 'rightWidth') }),
    lensField(),
  );

  const status = el('div', 'cal-status');
  status.setAttribute('aria-live', 'polite');

  const previews = el('div', 'cal-previews');
  const previewCanvases = {} as Record<RoomWall, HTMLCanvasElement>;
  for (const wall of ['left', 'right'] as const) {
    const fig = el('figure', 'cal-preview');
    const c = el('canvas', 'cal-preview-canvas');
    c.width = 0; c.height = 0;
    previewCanvases[wall] = c;
    fig.append(el('figcaption', '', wall === 'left' ? 'Left wall' : 'Right wall'), c);
    previews.append(fig);
  }

  const done = button('Done', () => close(), 'btn btn-primary cal-done');
  side.append(el('h2', 'cal-title', 'Calibrate room'), el('p', 'cal-instruction', INSTRUCTION), dims, list, status, previews, done);
  overlay.append(side, stage);

  function lensField(): HTMLElement {
    // numberField only flags invalid text on input; the value itself commits on change/blur.
    const f = numberField('Lens (35 mm equivalent)', room.focal35 ?? 0, () => {}, { min: 1 });
    const input = f.querySelector('input')!;
    if (room.focal35 === null) input.value = '';
    input.inputMode = 'decimal';
    input.placeholder = 'Unknown';
    input.addEventListener('input', () => {
      if (input.value.trim() === '') f.classList.remove('invalid'); // blank means "unknown"
    });
    input.addEventListener('change', () => {
      const t = input.value.trim();
      const n = Number(t);
      if (t === '') room.focal35 = null;
      else if (Number.isFinite(n) && n >= 1) room.focal35 = n;
      else return;
      changed();
    });
    const unit = el('span', 'cal-unit', 'mm');
    input.after(unit);
    f.append(el('span', 'cal-note', photoFocal !== null && photoFocal > 0 ? `From the photo: ${mm(photoFocal)}` : 'Not in the photo'));
    return f;
  }

  // ---- state → view ----
  function refreshRows(): void {
    for (const [id, r] of rows) {
      const set = !!room.lines[id];
      r.state.textContent = set ? 'set' : 'not set';
      r.li.classList.toggle('is-set', set);
      r.li.classList.toggle('selected', id === selected);
      r.pick.setAttribute('aria-pressed', String(id === selected));
      r.clear.disabled = !set;
    }
  }

  function refreshStatus(): void {
    status.replaceChildren();
    status.classList.toggle('ok', solve.ok);
    if (!solve.ok) {
      status.append(el('p', 'cal-status-main', solve.reason));
      if (solve.missing.length) status.append(el('p', 'cal-status-sub', `Not set: ${solve.missing.map((id) => LINE_NAMES[id]).join(', ')}`));
      return;
    }
    status.append(el('p', 'cal-status-main', 'Calibrated'));
    const all4 = ROOM_LINE_IDS.every((id) => room.lines[id]);
    if (all4 && solve.solvedFocal35 !== null) status.append(el('p', 'cal-status-sub', `Lens solved: ${solve.solvedFocal35.toFixed(1)} mm`));
    status.append(el('p', 'cal-status-sub', `Scale from wall height ${formatInches(room.wallHeight)} — check it's measured`));
    if (solve.solvedFocal35 === null && room.focal35 !== null) {
      status.append(el('p', 'cal-status-sub', `Using lens ${Math.round(room.focal35 * 10) / 10} mm — draw the fourth line for best accuracy`));
    }
    if (solve.floorAgreement !== null) status.append(el('p', 'cal-status-sub', `Floor lines agree within ${formatInches(solve.floorAgreement)}`));
    for (const w of solve.warnings) status.append(el('p', 'cal-status-warn', w));
  }

  function resizeCanvas(): void {
    const w = stage.clientWidth, h = stage.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    fit = fitRect(room.photo.width, room.photo.height, w, h);
  }

  function draw(): void {
    frame = 0;
    if (closed) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo, fit.ox, fit.oy, room.photo.width * fit.scale, room.photo.height * fit.scale);
    drawLines(ctx, fit, room, selected, false);
    if (solve.ok) {
      const cam = solve.camera;
      const segs = wallEdges(room).map(([a, b]) => projectSegment(cam, a, b)).filter((s): s is Segment => s !== null);
      drawOutlines(ctx, fit, segs);
    }
    drawHandles(ctx, fit, room);
    if (drag && pointerCss) {
      const center = room.lines[drag.id]?.[drag.end] ?? toPhoto(fit, pointerCss);
      const at = loupeRect(pointerCss, LOUPE_SIZE, { width: canvas.width / dpr, height: canvas.height / dpr });
      drawLoupe(ctx, photo, room, fit, center, at, LOUPE_SIZE, LOUPE_ZOOM);
    }
  }

  function scheduleDraw(): void {
    if (closed || frame) return;
    if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(draw);
    else draw();
  }

  function readPixels(): RGBAImage | null {
    if (pixels !== undefined) return pixels;
    const ctx = photo.getContext('2d', { willReadFrequently: true });
    pixels = ctx ? ctx.getImageData(0, 0, photo.width, photo.height) : null;
    return pixels;
  }

  function renderPreviews(): void {
    previewTimer = undefined;
    if (closed) return;
    previews.classList.toggle('pending', !solve.ok);
    const src = solve.ok ? readPixels() : null;
    for (const wall of ['left', 'right'] as const) {
      const c = previewCanvases[wall];
      if (!solve.ok || !src) { c.width = 0; c.height = 0; continue; }
      const img = unwarpWall(src, solve.camera, wall, room, PREVIEW_PX_PER_IN, OUTSIDE);
      c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d');
      if (!ctx) continue;
      const out = ctx.createImageData(img.width, img.height);
      out.data.set(img.data);
      ctx.putImageData(out, 0, 0);
    }
  }

  function schedulePreviews(): void {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreviews, PREVIEW_DELAY);
  }

  /** Re-solve and refresh everything; `commit` also reports the change (autosave). */
  function changed(commit = true): void {
    solve = solveProjectRoom(room);
    refreshRows();
    refreshStatus();
    scheduleDraw();
    schedulePreviews();
    if (commit) deps.onChange();
  }

  // ---- pointer interaction ----
  const clampPhoto = (p: Pt): Pt => ({
    x: Math.min(Math.max(p.x, 0), room.photo.width), y: Math.min(Math.max(p.y, 0), room.photo.height),
  });
  const cssPoint = (e: PointerEvent): Pt => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || drag) return;
    e.preventDefault();
    pointerCss = cssPoint(e);
    const p = toPhoto(fit, pointerCss);
    let hit = hitHandle(room.lines, p, HIT_RADIUS / fit.scale);
    // Lines often share an end (both ceilings meet at the corner): an unset selected line starts there.
    if (hit && hit.id !== selected && !room.lines[selected]) hit = null;
    if (hit) {
      const seg = room.lines[hit.id]!;
      selected = hit.id;
      drag = { ...hit, offset: { x: seg[hit.end].x - p.x, y: seg[hit.end].y - p.y }, before: [seg[0], seg[1]], isNew: false };
    } else {
      const inPhoto = p.x >= 0 && p.y >= 0 && p.x <= room.photo.width && p.y <= room.photo.height;
      if (!inPhoto) { pointerCss = null; return; }
      drag = { id: selected, end: 1, offset: { x: 0, y: 0 }, before: room.lines[selected], isNew: true };
      room.lines[selected] = [{ ...p }, { ...p }];
    }
    canvas.setPointerCapture?.(e.pointerId);
    canvas.classList.add('dragging');
    changed(false);
  });

  canvas.addEventListener('pointermove', (e) => {
    pointerCss = cssPoint(e);
    if (!drag) {
      const over = hitHandle(room.lines, toPhoto(fit, pointerCss), HIT_RADIUS / fit.scale);
      canvas.classList.toggle('over-handle', !!over);
      return;
    }
    const seg = room.lines[drag.id];
    if (!seg) return;
    const p = toPhoto(fit, pointerCss);
    const moved = clampPhoto({ x: p.x + drag.offset.x, y: p.y + drag.offset.y });
    room.lines[drag.id] = drag.end === 0 ? [moved, seg[1]] : [seg[0], moved];
    changed(false);
  });

  function endDrag(cancel: boolean): void {
    if (!drag) return;
    const d = drag;
    drag = null;
    pointerCss = null;
    canvas.classList.remove('dragging');
    const seg = room.lines[d.id];
    // A too-short segment (or a cancelled drag) is discarded: the line goes back to how it was.
    if (cancel || !seg || segLength(seg) < MIN_LENGTH) {
      if (d.before) room.lines[d.id] = d.before;
      else delete room.lines[d.id];
    } else if (d.isNew) {
      const at = ROOM_LINE_IDS.indexOf(d.id);
      const next = [...ROOM_LINE_IDS.slice(at + 1), ...ROOM_LINE_IDS.slice(0, at)].find((id) => !room.lines[id]);
      if (next) selected = next;
    }
    changed();
  }
  canvas.addEventListener('pointerup', () => endDrag(false));
  canvas.addEventListener('pointercancel', () => endDrag(true));
  canvas.addEventListener('lostpointercapture', () => endDrag(false));

  // ---- open / close ----
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (drag) { endDrag(true); return; }
    if (!isField(e.target)) close();
  };
  const onResize = () => { resizeCanvas(); draw(); };
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;

  const close = () => {
    if (current?.close !== close) return;
    current = null;
    closed = true;
    clearTimeout(previewTimer);
    if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
    observer?.disconnect();
    window.removeEventListener('resize', onResize);
    document.removeEventListener('keydown', onKey);
    release();
    if (opener?.isConnected) opener.focus();
  };

  const release = openOverlay(overlay);
  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);
  observer?.observe(stage);
  current = { overlay, close };
  refreshRows();
  refreshStatus();
  resizeCanvas();
  draw();
  schedulePreviews();
  done.focus();
  return close;
}
