import { describe, it, expect, afterEach } from 'vitest';
import { openShopSheetView } from '../src/ui/shopSheet';
import { defaultFrame, defaultProject } from '../src/model/defaults';

let close = () => {};
afterEach(() => { close(); document.body.innerHTML = ''; });

function open(frames: number) {
  const project = defaultProject('wall');
  while (project.frames.length < frames) project.frames.push({ ...defaultFrame(), id: `f${project.frames.length}`, name: `Extra ${project.frames.length}` });
  project.boards = [{ id: 'b1', label: 'Maple', nominal: '4/4', roughThickness: 1, width: 6, length: 96, count: 1 }];
  close = openShopSheetView({ project, frame: project.frames[0], onChange: () => {} });
  const tab = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.sheet-views button')].find((b) => b.textContent === label)!;
  return { project, tab, text: () => document.querySelector('.shop-sheet')!.textContent ?? '' };
}

describe('all frames sheet', () => {
  it('is offered only when the project has several frames', () => {
    open(1);
    expect(document.querySelector('.sheet-views')).toBeNull();
    expect(document.querySelector('.sheet-shared')).toBeNull();
  });

  it('says how the frames do together and switches both ways, keeping the lumber form', () => {
    const { tab, text } = open(5);
    const form = document.querySelector('[data-region="form"]')!.firstElementChild;
    expect(text()).toContain('All 5 frames together: not enough lumber');
    tab('All frames').click();
    expect(tab('All frames').getAttribute('aria-pressed')).toBe('true');
    expect(text()).toContain('Lumber for all 5 frames');
    expect(text()).toContain('No room found for');
    expect(text()).toContain('more like Maple');
    expect(document.querySelector('[data-region="form"]')!.firstElementChild).toBe(form);
    expect(document.querySelector('.board-svg')!.textContent).toContain('A Top');
    tab('This frame').click();
    expect(text()).toContain('3 Rabbet (table saw)');
    expect(text()).not.toContain('Lumber for all');
  });

  it('names every frame whose design has errors', () => {
    const { project, tab, text } = open(2);
    project.frames[1].moulding.rabbetWidth = 1.5;
    tab('All frames').click();
    expect(text()).toContain('Do not cut');
    expect(document.querySelector('.sheet-errors li')!.textContent).toContain('Extra 1');
  });
});
