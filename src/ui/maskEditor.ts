import type { Pt } from '../model/types';
import { stampBrush, type MaskImage } from '../calc/mask';
import { button, el, openOverlay } from './fields';
import { fitRect, toPhoto, type Fit } from './calibratorDraw';

export interface MaskEditorOptions {
  /** The decoded stored photo, at full stored resolution. */
  photo: HTMLCanvasElement;
  /** The mask to start from (mask resolution); never changed, the editor works on a copy. */
  mask: MaskImage;
  /** Re-runs detection; offered as "Detect again" when given. */
  detect?: () => Promise<MaskImage>;
  /** Gets a copy. If it returns a promise the editor closes once it resolves, or stays open and shows why it rejected. */
  onSave: (m: MaskImage) => void | Promise<unknown>;
}

type Tool = 'add' | 'erase';
/** Inclusive mask-pixel bounds. */
interface Rect { x0: number; y0: number; x1: number; y1: number }
interface Step { rect: Rect; before: Uint8Array }

export const MIN_BRUSH = 4;     // photo-display px (diameter)
export const MAX_BRUSH = 80;
export const DEFAULT_BRUSH = 24;
const MAX_UNDO = 20;
const TINT: [number, number, number] = [220, 30, 30]; // shown at 45% opacity (CSS)
const DETECT_ASK = 'Detecting again replaces your brush edits. Continue?';
const DISCARD_ASK = 'Discard your brush edits?';
const INSTRUCTION =
  'Paint over anything in front of the walls (furniture, lamps, plants) so frames hide behind it. Hold Alt to use the other tool.';

let current: { overlay: HTMLElement; close: () => void } | null = null;

/** Points from `from` (exclusive) to `to` (inclusive), at most `spacing` apart, so a fast drag leaves no gaps. */
export function strokeStamps(from: Pt, to: Pt, spacing: number): Pt[] {
  const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / spacing));
  return Array.from({ length: n }, (_, i) => {
    const t = (i + 1) / n;
    return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
  });
}

const union = (a: Rect | null, b: Rect): Rect =>
  a ? { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) } : b;

function crop(data: Uint8Array, width: number, r: Rect): Uint8Array {
  const w = r.x1 - r.x0 + 1, out = new Uint8Array(w * (r.y1 - r.y0 + 1));
  for (let y = r.y0; y <= r.y1; y++) out.set(data.subarray(y * width + r.x0, y * width + r.x1 + 1), (y - r.y0) * w);
  return out;
}

function paste(data: Uint8Array, width: number, r: Rect, patch: Uint8Array): void {
  const w = r.x1 - r.x0 + 1;
  for (let y = r.y0; y <= r.y1; y++) data.set(patch.subarray((y - r.y0) * w, (y - r.y0 + 1) * w), y * width + r.x0);
}

/** Opens the add/erase brush editor for a foreground mask, as a modal over the app. */
export function openMaskEditor(opts: MaskEditorOptions): { close(): void } {
  if (current?.overlay.isConnected) return { close: current.close };
  const { photo } = opts;
  const mask: MaskImage = { width: opts.mask.width, height: opts.mask.height, data: opts.mask.data.slice() };
  const start = mask.data.slice(); // what it was opened with, to tell an unchanged Save
  const full: Rect = { x0: 0, y0: 0, x1: mask.width - 1, y1: mask.height - 1 };
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  let tool: Tool = 'add';
  let size = DEFAULT_BRUSH;
  let fit: Fit = { scale: 1, ox: 0, oy: 0 };
  const history: Step[] = [];
  let dropped = false;   // undo steps fell off the end: there are edits even with an empty history
  let stroke: { last: Pt; snapshot: Uint8Array; rect: Rect | null } | null = null;
  let busy = false;      // detecting or saving
  let closed = false;

  // ---- layout ----
  const overlay = el('div', 'mask-editor-overlay');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Edit foreground');
  const side = el('div', 'mask-side');
  const stage = el('div', 'mask-stage');
  const canvas = el('canvas', 'mask-canvas');
  canvas.setAttribute('aria-label', 'Room photo: paint the foreground');
  const tint = el('canvas', 'mask-tint');
  tint.width = mask.width;
  tint.height = mask.height;
  const brush = el('div', 'mask-brush');
  stage.append(canvas, tint, brush);

  const tools = el('div', 'seg mask-tools');
  const toolButtons = (['add', 'erase'] as const).map((t) => {
    const b = button(t === 'add' ? 'Add' : 'Erase', () => { tool = t; refresh(); }, 'seg-btn');
    tools.append(b);
    return [t, b] as const;
  });

  const sizeField = el('label', 'field mask-size');
  const slider = el('input');
  slider.type = 'range';
  slider.min = String(MIN_BRUSH);
  slider.max = String(MAX_BRUSH);
  slider.value = String(size);
  slider.addEventListener('input', () => { size = Number(slider.value); refreshBrush(); });
  const sizeHead = el('span', 'field-head');
  sizeHead.append(el('span', 'field-label', 'Brush size'));
  sizeField.append(sizeHead, slider);

  const undo = button('Undo', () => undoStep(), 'btn');
  const clear = button('Clear', () => replaceAll(new Uint8Array(mask.data.length)), 'btn');
  const again = opts.detect ? button('Detect again', () => void detectAgain(), 'btn') : null;
  const edits = el('div', 'mask-edits');
  edits.append(undo, clear, ...(again ? [again] : []));

  const status = el('p', 'mask-status');
  status.setAttribute('aria-live', 'polite');
  const cancel = button('Cancel', () => cancelEdits(), 'btn');
  const save = button('Save', () => saveMask(), 'btn btn-primary');
  const actions = el('div', 'mask-actions');
  actions.append(cancel, save);

  side.append(el('h2', 'mask-title', 'Edit foreground'), el('p', 'mask-instruction', INSTRUCTION), tools, sizeField, edits, status, actions);
  overlay.append(side, stage);

  // ---- state → view ----
  const dirty = () => history.length > 0 || dropped;

  function refresh(): void {
    for (const [t, b] of toolButtons) {
      b.classList.toggle('active', t === tool);
      b.setAttribute('aria-pressed', String(t === tool));
    }
    undo.disabled = busy || history.length === 0;
    clear.disabled = busy;
    save.disabled = busy;
    if (again) again.disabled = busy;
  }

  function refreshBrush(): void {
    brush.style.width = brush.style.height = `${size}px`;
  }

  /** Redraws the tint for one rectangle of the mask only. */
  function paintTint(r: Rect): void {
    const ctx = tint.getContext('2d');
    if (!ctx) return;
    const w = r.x1 - r.x0 + 1, h = r.y1 - r.y0 + 1;
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (mask.data[(r.y0 + y) * mask.width + r.x0 + x]) {
          img.data[o] = TINT[0]; img.data[o + 1] = TINT[1]; img.data[o + 2] = TINT[2]; img.data[o + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, r.x0, r.y0);
  }

  function layout(): void {
    if (closed) return;
    const w = stage.clientWidth, h = stage.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    fit = fitRect(photo.width, photo.height, w, h);
    Object.assign(tint.style, {
      left: `${fit.ox}px`, top: `${fit.oy}px`, width: `${photo.width * fit.scale}px`, height: `${photo.height * fit.scale}px`,
    });
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo, fit.ox, fit.oy, photo.width * fit.scale, photo.height * fit.scale);
  }

  // ---- edits ----
  function push(step: Step): void {
    history.push(step);
    if (history.length > MAX_UNDO) { history.shift(); dropped = true; }
  }

  function undoStep(): void {
    if (busy) return;
    const step = history.pop();
    if (!step) return;
    paste(mask.data, mask.width, step.rect, step.before);
    paintTint(step.rect);
    refresh();
  }

  /** Replaces the whole mask, as one undo step. */
  function replaceAll(data: Uint8Array): void {
    push({ rect: full, before: mask.data.slice() });
    mask.data.set(data);
    paintTint(full);
    refresh();
  }

  async function detectAgain(): Promise<void> {
    if (!opts.detect || busy) return;
    if (dirty() && !window.confirm(DETECT_ASK)) return;
    busy = true;
    status.textContent = 'Detecting…';
    refresh();
    try {
      const found = await opts.detect();
      if (closed) return;
      if (found.width !== mask.width || found.height !== mask.height) throw new Error("The detected foreground doesn't fit this photo.");
      replaceAll(found.data);
      status.textContent = '';
    } catch (e) {
      status.textContent = e instanceof Error && e.message ? e.message : "Couldn't find the foreground.";
    } finally {
      busy = false;
      refresh();
    }
  }

  function saveMask(): void {
    if (busy) return;
    // Nothing changed: just close, so an auto-detected mask isn't turned into a hand-made one.
    if (mask.data.every((v, i) => v === start[i])) { close(); return; }
    const result = opts.onSave({ width: mask.width, height: mask.height, data: mask.data.slice() });
    if (!(result instanceof Promise)) { close(); return; }
    busy = true;
    status.textContent = 'Saving…';
    refresh();
    result.then(close, (e: unknown) => {
      busy = false;
      status.textContent = e instanceof Error && e.message ? e.message : "Couldn't save the foreground.";
      refresh();
    });
  }

  function cancelEdits(): void {
    if (dirty() && !window.confirm(DISCARD_ASK)) return;
    close();
  }

  // ---- pointer interaction ----
  const cssPoint = (e: PointerEvent): Pt => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  /** Pointer → mask pixel coordinates (stampBrush treats a pixel's index as its centre). */
  const maskPoint = (css: Pt): Pt => {
    const p = toPhoto(fit, css);
    return { x: (p.x * mask.width) / photo.width - 0.5, y: (p.y * mask.height) / photo.height - 0.5 };
  };
  const radius = () => ((size / 2) / fit.scale) * (mask.width / photo.width);

  function stampAt(p: Pt, r: number, value: 0 | 255): void {
    const rect = {
      x0: Math.max(0, Math.floor(p.x - r)), y0: Math.max(0, Math.floor(p.y - r)),
      x1: Math.min(mask.width - 1, Math.ceil(p.x + r)), y1: Math.min(mask.height - 1, Math.ceil(p.y + r)),
    };
    if (!stroke || rect.x0 > rect.x1 || rect.y0 > rect.y1) return;
    stampBrush(mask, p.x, p.y, r, value);
    stroke.rect = union(stroke.rect, rect);
    paintTint(rect);
  }

  const valueFor = (e: PointerEvent): 0 | 255 => ((tool === 'add') !== e.altKey ? 255 : 0);

  function moveBrush(css: Pt): void {
    brush.style.transform = `translate(${css.x - size / 2}px, ${css.y - size / 2}px)`;
    brush.classList.add('shown');
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || stroke || busy || closed) return;
    e.preventDefault();
    const p = maskPoint(cssPoint(e));
    stroke = { last: p, snapshot: mask.data.slice(), rect: null };
    stampAt(p, radius(), valueFor(e));
    canvas.setPointerCapture?.(e.pointerId);
  });

  canvas.addEventListener('pointermove', (e) => {
    const css = cssPoint(e);
    moveBrush(css);
    if (!stroke) return;
    const p = maskPoint(css), r = radius(), value = valueFor(e);
    for (const q of strokeStamps(stroke.last, p, Math.max(r / 2, 0.5))) stampAt(q, r, value);
    stroke.last = p;
  });

  function endStroke(): void {
    if (!stroke) return;
    const s = stroke;
    stroke = null;
    if (s.rect) push({ rect: s.rect, before: crop(s.snapshot, mask.width, s.rect) });
    refresh();
  }
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
  canvas.addEventListener('lostpointercapture', endStroke);
  canvas.addEventListener('pointerleave', () => brush.classList.remove('shown'));

  // ---- open / close ----
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (stroke) { endStroke(); return; }
    if (!busy) cancelEdits();
  };
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(layout) : null;

  function close(): void {
    if (current?.close !== close) return;
    current = null;
    closed = true;
    stroke = null;
    observer?.disconnect();
    window.removeEventListener('resize', layout);
    document.removeEventListener('keydown', onKey);
    release();
    if (opener?.isConnected) opener.focus();
  }

  const release = openOverlay(overlay);
  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', layout);
  observer?.observe(stage);
  current = { overlay, close };
  refresh();
  refreshBrush();
  layout();
  paintTint(full);
  toolButtons[0][1].focus(); // not Save: Enter on open would save the unchanged mask
  return { close };
}
