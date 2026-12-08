import { describe, it, expect } from 'vitest';
import { fromFolderJson, planFiles, safeName, toFolderJson, uniqueName, extFor } from '../../src/folder/format';
import { defaultFrame, defaultProject } from '../../src/model/defaults';

function sample() {
  const p = defaultProject('room');
  p.room = { photo: { key: 'r', width: 4, height: 3 }, wallHeight: 92.5, leftWidth: 144, rightWidth: 94, focal35: 26, lines: {}, mask: 'm' };
  p.frames = [defaultFrame(), defaultFrame()];
  p.frames[0].name = 'Frame 1';
  p.frames[1].name = 'Frame 1';
  p.frames[0].art.imageKey = 'a1';
  p.frames[1].art.imageKey = 'a2';
  return p;
}
const types = { r: 'image/heic', m: 'image/png', a1: 'image/jpeg', a2: 'image/jpeg' };

describe('folder format', () => {
  it('folder names are safe and distinct', () => {
    expect(safeName('a/b:c*?')).toBe('abc');
    expect(safeName('  ..hidden ')).toBe('hidden');
    expect(safeName('***')).toBe('Untitled');
    expect(uniqueName('Smith', new Set(['smith']))).toBe('Smith (2)');
    expect(uniqueName('Deleted projects', new Set())).toBe('Deleted projects (2)');
    expect(extFor('image/webp')).toBe('webp');
    expect(extFor('text/plain')).toBe('bin');
  });

  it('art files are named per frame and unique', () => {
    const p = sample();
    const f = planFiles(p, types);
    expect(f.art[p.frames[0].id]).toBe('art - Frame 1.jpg');
    expect(f.art[p.frames[1].id]).toBe('art - Frame 1 (2).jpg');
    expect(f.room).toBe('room.heic');
    expect(f.outline).toBe('outline.png');
  });

  it('plans no outline when the room has no mask', () => {
    const p = sample();
    p.room!.mask = null;
    const f = planFiles(p, types);
    expect(f.room).toBe('room.heic');
    expect(f.outline).toBeNull();
  });

  it('plans nothing for a project without room or art', () => {
    const p = defaultProject('wall');
    p.frames = [defaultFrame()];
    expect(planFiles(p, {})).toEqual({ room: null, outline: null, art: {} });
  });

  it('toFolderJson and fromFolderJson round-trip', () => {
    const p = sample();
    const files = planFiles(p, types);
    const out = fromFolderJson(toFolderJson(p, files));
    expect(out.files).toEqual(files);
    const expected = structuredClone(p);
    expected.room!.photo.key = '';
    expected.room!.mask = null;
    expected.frames.forEach((f) => { f.art.imageKey = null; });
    expect(out.project).toEqual(expected);
    expect(JSON.parse(toFolderJson(p, files)).app).toBe('frame-designer');
  });

  it('fromFolderJson rejects a non-project', () => {
    expect(() => fromFolderJson('{}')).toThrow();
  });
});
