import { describe, it, expect, afterEach } from 'vitest';
import { renderShopSheet, boardDiagramSvg, openShopSheetView } from '../src/ui/shopSheet';
import { computeFrame } from '../src/calc/frameGeometry';
import { computeCutList } from '../src/calc/cutList';
import { planLumber } from '../src/calc/lumber';
import { defaultProject } from '../src/model/defaults';

function setup(boards = true) {
  const project = defaultProject('wall');
  if (boards) project.boards = [{ id: 'b1', label: 'Maple', nominal: '4/4', roughThickness: 1, width: 6, length: 96, count: 1 }];
  const frame = project.frames[0];
  const dims = computeFrame(frame);
  const cut = computeCutList(frame, dims, project.allowances, project.sticks);
  const lumber = planLumber(cut, project.boards, project.allowances, project.orientation, project.sticks);
  return { project, frame, dims, cut, lumber };
}

describe('shop sheet', () => {
  it('shows the reference values and the verdict', () => {
    const { project, frame, dims, cut, lumber } = setup();
    const text = renderShopSheet(project, frame, dims, cut, lumber).textContent ?? '';
    for (const s of ['105 17/32"', '15/32"', '1 1/8"', '9/32"', '21 3/8"', '25 3/8"', 'Enough lumber', 'v0.1.0']) {
      expect(text).toContain(s);
    }
    expect(text).toContain('Fence to near side of blade');
    expect(text).not.toContain('far side');
    expect(text).toContain('Back face down (front up), outer edge against fence');
    for (const h of ['1 Rough stock', '2 Milled stick', '3 Rabbet (table saw)', '4 Miters', '5 Package', '6 Summary']) {
      expect(text).toContain(h);
    }
  });

  it('blocks cutting when the design has errors and lists every warning', () => {
    const { project, frame } = setup();
    frame.moulding.rabbetWidth = 1.5; // as wide as the face: error
    frame.moulding.rabbetDepth = 0.25; // shallower than the stack: warning
    const dims = computeFrame(frame);
    const cut = computeCutList(frame, dims, project.allowances, project.sticks);
    const lumber = planLumber(cut, project.boards, project.allowances, project.orientation, project.sticks);
    const sheet = renderShopSheet(project, frame, dims, cut, lumber);
    const block = sheet.querySelector('.sheet-errors')!;
    expect(block).not.toBeNull();
    expect(block.textContent).toContain('Do not cut: this design has errors');
    expect(block.textContent).toContain('rabbet width');
    const warnings = sheet.querySelector('.sheet-design-warnings')!;
    expect(warnings.textContent).toContain('deeper than the rabbet');
    // the warnings come before section 1
    const s1 = [...sheet.querySelectorAll('h2')].find((h) => h.textContent === '1 Rough stock')!;
    expect(block.compareDocumentPosition(s1) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('has no error block for a sound design', () => {
    const { project, frame, dims, cut, lumber } = setup();
    expect(renderShopSheet(project, frame, dims, cut, lumber).querySelector('.sheet-errors')).toBeNull();
  });

  it('says so when lumber is short', () => {
    const { project, frame, dims, cut, lumber } = setup(false);
    const text = renderShopSheet(project, frame, dims, cut, lumber).textContent ?? '';
    expect(text).toContain('Not enough lumber');
  });

  it('names a single board by its label and copies by number', () => {
    const one = setup();
    const rows = (el: HTMLElement) => [...el.querySelectorAll('.sheet-rest tbody tr th, .sheet-s1-body tbody tr th')].map((t) => t.textContent);
    const sheet1 = renderShopSheet(one.project, one.frame, one.dims, one.cut, one.lumber);
    expect(rows(sheet1)).toContain('Maple');
    expect(rows(sheet1)).not.toContain('Maple 1');
    const two = setup();
    two.project.boards[0].count = 2;
    const sheet2 = renderShopSheet(two.project, two.frame, two.dims, two.cut, planLumber(two.cut, two.project.boards, two.project.allowances, 'auto', 1));
    expect(rows(sheet2)).toContain('Maple #1');
  });

  it('draws four labeled pieces per stick set', () => {
    const { project, cut, lumber } = setup();
    const svg = boardDiagramSvg(project.boards[0], 0, lumber, project.allowances, cut);
    expect(svg.match(/data-piece=/g)).toHaveLength(4);
    expect(boardDiagramSvg(project.boards[0], 0, lumber, project.allowances).match(/data-piece=/g)).toHaveLength(4);
  });
});

describe('shop sheet overlay', () => {
  const overlays = () => document.querySelectorAll('.shop-sheet-overlay');
  const press = (target: EventTarget, key: string) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  const open = () => {
    const { project, frame } = setup();
    return openShopSheetView({ project, frame, onChange: () => {} });
  };
  afterEach(() => { document.body.replaceChildren(); });

  it('closes on Escape outside a field', () => {
    open();
    press(document.body, 'Escape');
    expect(overlays()).toHaveLength(0);
  });

  it('keeps the sheet open when Escape is pressed in an input or select', () => {
    open();
    const input = document.querySelector<HTMLInputElement>('.shop-sheet-overlay input')!;
    input.focus();
    press(input, 'Escape');
    expect(overlays()).toHaveLength(1);
    press(document.querySelector('.shop-sheet-overlay select')!, 'Escape');
    expect(overlays()).toHaveLength(1);
  });

  it('opens only one overlay', () => {
    const close = open();
    const again = open();
    expect(overlays()).toHaveLength(1);
    again();
    expect(overlays()).toHaveLength(0);
    close();
    expect(overlays()).toHaveLength(0);
  });

  it('moves focus to Close and restores it on close', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const close = open();
    expect(document.activeElement?.textContent).toBe('Close');
    close();
    expect(document.activeElement).toBe(opener);
  });
});
