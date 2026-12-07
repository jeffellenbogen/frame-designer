import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderRoomPanel } from '../src/ui/roomPanel';
import { defaultProject } from '../src/model/defaults';
import type { Project, RoomSetup } from '../src/model/types';
import { lookCamera, projectLines, TRUTH_ROOM } from './helpers/roomCamera';

const W = 2560, H = 1920;

function roomProject(lines: RoomSetup['lines'] = {}): Project {
  const p = defaultProject('room');
  p.room = { photo: { key: 'p1', width: W, height: H }, ...TRUTH_ROOM, focal35: null, lines, mask: null };
  return p;
}

function render(project: Project) {
  const deps = { project, choosePhoto: vi.fn(), calibrate: vi.fn() };
  const root = renderRoomPanel(deps);
  document.body.append(root);
  const buttonNamed = (text: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent === text) ?? null;
  return { root, deps, buttonNamed };
}

describe('room panel', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('offers to choose a photo when there is no room', () => {
    const { root, deps, buttonNamed } = render(defaultProject('room'));
    const choose = buttonNamed('Choose room photo…');
    expect(choose).not.toBeNull();
    expect(root.textContent).toContain('Measure the wall height and both wall widths first.');
    choose!.click();
    expect(deps.choosePhoto).toHaveBeenCalledTimes(1);
  });

  it('reads "Not calibrated yet" without lines and offers Calibrate…', () => {
    const { root, deps, buttonNamed } = render(roomProject());
    expect(root.querySelector('.room-status')?.textContent).toBe('Not calibrated yet');
    buttonNamed('Calibrate…')!.click();
    expect(deps.calibrate).toHaveBeenCalledTimes(1);
  });

  it('reads "Calibrated" with clean lines from the truth camera, and lists the walls', () => {
    const cam = lookCamera([80, 62, 110], [20, 48, 25], 0.03, 1000, W, H);
    const { root } = render(roomProject(projectLines(cam)));
    expect(root.querySelector('.room-status')?.textContent).toBe('Calibrated · scale from 92 1/2" wall height');
    const walls = root.querySelector('.room-walls')?.textContent ?? '';
    expect(walls).toContain('92 1/2"');
    expect(walls).toBe('Walls: 92 1/2" tall · left 144" · right 94"');
  });

  it('shows the foreground line under the status only once calibrated', () => {
    const cam = lookCamera([80, 62, 110], [20, 48, 25], 0.03, 1000, W, H);
    const line = () => { const p = document.createElement('p'); p.className = 'room-foreground'; p.textContent = 'Foreground: detected'; return p; };
    const calibrated = renderRoomPanel({ project: roomProject(projectLines(cam)), choosePhoto: vi.fn(), calibrate: vi.fn(), foreground: line() });
    expect(calibrated.querySelector('.room-status + .room-foreground')?.textContent).toBe('Foreground: detected');
    const not = renderRoomPanel({ project: roomProject(), choosePhoto: vi.fn(), calibrate: vi.fn(), foreground: line() });
    expect(not.querySelector('.room-foreground')).toBeNull();
  });

  it('asks before replacing a photo that has calibration lines', () => {
    const cam = lookCamera([80, 62, 110], [20, 48, 25], 0.03, 1000, W, H);
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { deps, buttonNamed } = render(roomProject(projectLines(cam)));
    buttonNamed('Replace photo…')!.click();
    expect(ask).toHaveBeenCalledWith('Replacing the photo clears the calibration lines. Continue?');
    expect(deps.choosePhoto).not.toHaveBeenCalled();
    ask.mockReturnValue(true);
    buttonNamed('Replace photo…')!.click();
    expect(deps.choosePhoto).toHaveBeenCalledTimes(1);
  });

  it('replaces without asking when there are no lines', () => {
    const ask = vi.spyOn(window, 'confirm');
    const { deps, buttonNamed } = render(roomProject());
    buttonNamed('Replace photo…')!.click();
    expect(ask).not.toHaveBeenCalled();
    expect(deps.choosePhoto).toHaveBeenCalledTimes(1);
  });
});

describe('room controller: replacing the photo', () => {
  it('clears the mask along with the calibration lines', async () => {
    vi.resetModules();
    vi.doMock('../src/ui/roomPhoto', () => ({
      loadRoomPhoto: async () => ({ blob: new Blob(['x']), width: 40, height: 30, focal35: 30 }),
      photoToCanvas: async () => document.createElement('canvas'),
    }));
    const { createRoomController } = await import('../src/ui/roomPanel');
    const project = roomProject({ leftCeiling: [{ x: 1, y: 2 }, { x: 3, y: 4 }] });
    project.room!.mask = 'm1';
    const changed = vi.fn();
    const photos = { put: async () => 'p2', get: async () => null, remove: async () => {}, keys: async () => [] as string[] };
    const store = { list: () => [], load: () => null } as never;
    const ctl = createRoomController({
      project: () => project, photos, store, changed, error: vi.fn(),
      viewport: { setRoomPhoto: vi.fn() },
    });
    let input!: HTMLInputElement;
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) { input = this; });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const panel = ctl.panel();
    [...panel.querySelectorAll('button')].find((b) => b.textContent === 'Replace photo…')!.click();
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.jpg')], configurable: true });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    expect(project.room!.photo.key).toBe('p2');
    expect(project.room!.mask).toBeNull();
    expect(project.room!.lines).toEqual({});
    vi.doUnmock('../src/ui/roomPhoto');
  });
});
