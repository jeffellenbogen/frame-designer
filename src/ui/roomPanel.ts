import type { Project, RoomSetup } from '../model/types';
import { defaultRoom, ROOM_LINE_IDS } from '../model/room';
import type { PhotoStore } from '../model/photoStore';
import { solveProjectRoom } from '../calc/calibration';
import type { ViewName } from '../scene/viewport';
import { formatInches, formatSize } from '../units';
import { button, el, section } from './fields';
import { loadRoomPhoto, photoToCanvas } from './roomPhoto';
import { openCalibrator } from './calibrator';
import { prunePhotosFor, type Store } from './projectList';

export interface RoomPanelDeps {
  project: Project;
  choosePhoto: () => void;        // opens the file picker; the app handles loadRoomPhoto → photos.put → defaultRoom / replace
  calibrate: () => void;          // opens the calibrator
  /** The decoded room photo for the thumbnail, once loaded. */
  photo?: HTMLCanvasElement | null;
  /** The foreground status line, shown once the room is calibrated. */
  foreground?: HTMLElement | null;
}

const HINT = 'A photo of the corner where the art will hang. Measure the wall height and both wall widths first.';
const REPLACE_ASK = 'Replacing the photo clears the calibration lines. Continue?';
const MISSING = "The room photo isn't stored in this browser any more; choose it again.";
const THUMB_WIDTH = 320;

let solved: { sig: string; ok: boolean } | null = null;
/** True when the room's lines solve to a camera (memoised on the room's contents). */
export function isRoomSolved(room: RoomSetup | null): boolean {
  if (!room) return false;
  const sig = JSON.stringify(room);
  if (solved?.sig !== sig) solved = { sig, ok: solveProjectRoom(room).ok };
  return solved.ok;
}

const cornerShown = (p: Project) => p.mode === 'room' && isRoomSolved(p.room);

/**
 * View buttons for the project's mode. `key` changes when the set of buttons does, and per calibrated
 * room project, so opening one starts on Photo.
 */
export function viewChoices(p: Project): { key: string; items: { label: string; value: ViewName }[]; initial: ViewName } {
  if (cornerShown(p)) {
    return {
      key: `room:${p.id}`,
      initial: 'photo',
      items: [
        { label: 'Photo', value: 'photo' }, { label: 'Left wall', value: 'left' }, { label: 'Right wall', value: 'right' },
        { label: 'Corner', value: 'corner' }, { label: 'Orbit', value: 'orbit' },
      ],
    };
  }
  return { key: 'plain', initial: 'front', items: [{ label: 'Front', value: 'front' }, { label: 'Angle', value: 'angle' }, { label: 'Orbit', value: 'orbit' }] };
}

export function stageHintText(p: Project): string {
  if (p.mode === 'frame') return 'Frame only · true scale';
  if (p.mode === 'room') return cornerShown(p) ? 'Room photo · drag a frame to move it' : 'Calibrate the room photo to place frames in it.';
  return `Wall ${formatSize(p.wall)} · drag a frame to move it`;
}

function thumbnail(photo: HTMLCanvasElement | null | undefined): HTMLElement {
  const box = el('div', 'room-thumb');
  if (!photo) return box;
  const c = el('canvas');
  c.width = THUMB_WIDTH;
  c.height = Math.max(1, Math.round((THUMB_WIDTH * photo.height) / photo.width));
  c.getContext('2d')?.drawImage(photo, 0, 0, c.width, c.height);
  box.append(c);
  return box;
}

/** The left-panel Room section. */
export function renderRoomPanel(deps: RoomPanelDeps): HTMLElement {
  const room = deps.project.room;
  if (!room) {
    return section('Room', button('Choose room photo…', deps.choosePhoto, 'btn btn-add'), el('p', 'help', HINT));
  }
  const ok = isRoomSolved(room);
  const actions = el('div', 'room-actions');
  actions.append(
    button('Calibrate…', deps.calibrate, ok ? 'btn' : 'btn btn-primary'),
    button('Replace photo…', () => {
      const hasLines = ROOM_LINE_IDS.some((id) => room.lines[id]);
      if (hasLines && !confirm(REPLACE_ASK)) return;
      deps.choosePhoto();
    }, 'btn btn-quiet'),
  );
  return section(
    'Room',
    thumbnail(deps.photo),
    el('p', 'room-walls', `Walls: ${formatInches(room.wallHeight)} tall · left ${formatInches(room.leftWidth)} · right ${formatInches(room.rightWidth)}`),
    el('p', `room-status${ok ? ' ok' : ''}`, ok ? `Calibrated · scale from ${formatInches(room.wallHeight)} wall height` : 'Not calibrated yet'),
    ...(ok && deps.foreground ? [deps.foreground] : []),
    actions,
  );
}

export interface RoomControllerDeps {
  project: () => Project;
  photos: PhotoStore;
  store: Store;
  viewport: { setRoomPhoto(photo: { key: string; canvas: HTMLCanvasElement } | null): void };
  /** The room changed: recompute, refresh and save now. */
  changed: () => void;
  error: (message: string) => void;
  /** Renders the live foreground status line (see ./foreground). */
  foreground?: { line(): HTMLElement };
}

/** Owns the room photo: picking, loading into the viewport, calibrating, and the left-panel section. */
export function createRoomController(deps: RoomControllerDeps) {
  let cache: { key: string; canvas: HTMLCanvasElement } | null = null;
  let pending: { key: string; promise: Promise<HTMLCanvasElement> } | null = null;
  let requested: string | null = null;
  let panelEl: HTMLElement | null = null;
  const fail = (e: unknown, fallback: string) => deps.error(e instanceof Error ? e.message : fallback);

  const file = el('input');
  file.type = 'file';
  file.accept = 'image/*';
  file.addEventListener('change', () => {
    const picked = file.files?.[0];
    file.value = '';
    if (picked) void usePhoto(picked);
  });

  /** The decoded stored photo for a key, cached (also the foreground editor's photo). */
  function canvasFor(key: string): Promise<HTMLCanvasElement> {
    if (cache?.key === key) return Promise.resolve(cache.canvas);
    if (pending?.key === key) return pending.promise;
    const promise = (async () => {
      const blob = await deps.photos.get(key);
      if (!blob) throw new Error(MISSING);
      const canvas = await photoToCanvas(blob);
      cache = { key, canvas };
      return canvas;
    })().finally(() => { if (pending?.promise === promise) pending = null; });
    pending = { key, promise };
    return promise;
  }

  function redraw(): void {
    if (panelEl?.isConnected) panelEl.replaceWith(panel());
  }

  function panel(): HTMLElement {
    const p = deps.project();
    panelEl = renderRoomPanel({
      project: p, choosePhoto: () => file.click(), calibrate: () => void calibrate(),
      photo: cache && cache.key === p.room?.photo.key ? cache.canvas : null,
      foreground: p.room && isRoomSolved(p.room) ? deps.foreground?.line() : null,
    });
    return panelEl;
  }

  function openFor(room: RoomSetup, canvas: HTMLCanvasElement, photoFocal35?: number | null): void {
    openCalibrator({ room, photo: canvas, photoFocal35, onChange: () => { deps.changed(); redraw(); } });
  }

  async function calibrate(): Promise<void> {
    const p = deps.project();
    const room = p.room;
    if (!room) return;
    try {
      const canvas = await canvasFor(room.photo.key);
      if (deps.project() === p && p.room === room) openFor(room, canvas);
    } catch (e) { fail(e, "Couldn't load the room photo."); }
  }

  async function usePhoto(picked: File): Promise<void> {
    const p = deps.project();
    try {
      const loaded = await loadRoomPhoto(picked);
      const key = await deps.photos.put(loaded.blob);
      const canvas = await photoToCanvas(loaded.blob);
      if (deps.project() !== p) return; // switched projects meanwhile; the orphan is pruned in a later session
      const photo = { key, width: loaded.width, height: loaded.height };
      const replaced = !!p.room;
      if (p.room) Object.assign(p.room, { photo, focal35: loaded.focal35, lines: {}, mask: null });
      else p.room = defaultRoom(photo, loaded.focal35, p.wall);
      cache = { key, canvas };
      requested = key;
      deps.viewport.setRoomPhoto(cache);
      deps.changed();
      redraw();
      openFor(p.room, canvas, loaded.focal35);
      if (replaced) prunePhotosFor(deps.store, deps.photos, key);
    } catch (e) { fail(e, "Couldn't read this photo."); }
  }

  /** Loads the photo into the viewport whenever the project's photo key changes; stale loads are dropped. */
  function sync(): void {
    const key = deps.project().room?.photo.key ?? null;
    if (key === requested) return;
    requested = key;
    if (!key) { deps.viewport.setRoomPhoto(null); return; }
    canvasFor(key).then((canvas) => {
      if (requested !== key) return;
      deps.viewport.setRoomPhoto({ key, canvas });
      redraw();
    }, (e) => { if (requested === key) fail(e, "Couldn't load the room photo."); });
  }

  return { panel, sync, photo: canvasFor };
}
