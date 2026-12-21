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
    for (const s of ['105 17/32"', '15/32"', '1 1/8"', '9/32"', '21 3/8"', '25 3/8"', 'Enough lumber', 'v0.5.6']) {
      expect(text).toContain(s);
    }
    expect(text).toContain('Fence to near side of blade');
    expect(text).not.toContain('far side');
    expect(text).toContain('Back face down (front up), outer edge against fence');
    for (const h of ['1 Rough stock', '2 Milled stick', '3 Rabbet (table saw)', '4 Miters', '5 Package', '6 Summary']) {
      expect(text).toContain(h);
    }
  });

  it('gives the mat window at the front face and at the back of the bevel', () => {
    const { project, frame, dims, cut, lumber } = setup();
    const sheet = renderShopSheet(project, frame, dims, cut, lumber);
    const cell = (k: string) => [...sheet.querySelectorAll('tr')].find((r) => r.querySelector('th')?.textContent === k)?.querySelector('td')?.textContent;
    expect(cell('Mat window, front face')).toContain('(15.750)');
    expect(cell('Mat window, back (45° bevel)')).toContain('(15.640)');
    expect(cell('Mat window, back (45° bevel)')).toContain('(19.640)');
    expect(sheet.textContent).toContain('Mat window offsets are to the front face');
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

  it('lists the planned sticks in section 2 when the boards place them', () => {
    const { project, frame, dims, cut, lumber } = setup();
    const sheet = renderShopSheet(project, frame, dims, cut, lumber);
    const s2 = [...sheet.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent === '2 Milled stick')!;
    expect(s2.textContent).toContain('The frame needs one 105 17/32" stick for continuous grain; your boards split it as below.');
    const rows = [...s2.querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => c.textContent));
    expect(rows).toHaveLength(2);
    expect(rows[0][rows[0].length - 1]).toBe('Top, Right, Bottom');
    expect(rows[0].join(' ')).toContain('77 19/32"');
    expect(rows[1][rows[1].length - 1]).toBe('Left');
    expect(rows[1].join(' ')).toContain('29 3/4"');
    // the ideal 105 17/32" stick is only a note, never a table row
    expect(rows.some((r) => r.join(' ').includes('105 17/32"'))).toBe(false);
  });

  it('lists the ideal stick in section 2 when no boards are entered', () => {
    const { project, frame, dims, cut, lumber } = setup(false);
    const sheet = renderShopSheet(project, frame, dims, cut, lumber);
    const s2 = [...sheet.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent === '2 Milled stick')!;
    const rows = [...s2.querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => c.textContent));
    expect(rows).toHaveLength(1);
    expect(rows[0][0]).toBe('Stick 1');
    expect(rows[0][1]).toContain('105 17/32"');
    expect(rows[0][2]).toBe('Top, Right, Bottom, Left');
    expect(s2.textContent).not.toContain('your boards split it');
  });

  it('draws four labeled pieces per stick set', () => {
    const { project, lumber } = setup();
    const svg = boardDiagramSvg(project.boards[0], 0, lumber);
    expect(svg.match(/data-piece=/g)).toHaveLength(4);
  });

  it('draws the diagram schematically from the planned piece positions', () => {
    const { project, lumber } = setup();
    const holder = document.createElement('div');
    holder.innerHTML = boardDiagramSvg(project.boards[0], 0, lumber);
    const svg = holder.querySelector('svg')!;
    // one row per used strip, each at least 28 units tall, plus a hatched unused-width row
    const rows = [...svg.querySelectorAll<SVGRectElement>('rect.strip')];
    expect(rows.map((r) => r.dataset.strip)).toEqual(['0', '1']);
    rows.forEach((r) => expect(Number(r.getAttribute('height'))).toBeGreaterThanOrEqual(28));
    const unused = svg.querySelector('.unused-width')!;
    expect(unused).not.toBeNull();
    expect(holder.textContent).toContain('Unused width 2 1/4"');
    // pieces sit where the plan puts them: the top starts 4" into a 96" board drawn 700 units long
    const pts = (name: string) => svg.querySelector(`polygon[data-piece="${name}"]`)!.getAttribute('points')!
      .split(' ').map((p) => p.split(',').map(Number));
    const top = pts('top');
    expect(Math.min(...top.map((p) => p[0]))).toBeCloseTo((4 * 700) / 96, 1);
    expect(Math.max(...top.map((p) => p[0]))).toBeCloseTo((27.75 * 700) / 96, 1);
    // every piece has its short edge on the same side (the bottom of its row): no alternating
    for (const name of ['top', 'right', 'bottom', 'left']) {
      const [a, b, c, d] = pts(name);
      expect(a[1]).toBeLessThan(d[1]);
      expect(b[0] - a[0]).toBeGreaterThan(c[0] - d[0]);
    }
    // labels name the piece and its long point, at a printable size
    expect(holder.textContent).toContain('Top');
    expect(holder.textContent).toContain('23 3/4"');
    expect(holder.textContent).toContain('27 3/4"');
    for (const t of svg.querySelectorAll('text')) expect(Number(t.getAttribute('font-size'))).toBeGreaterThanOrEqual(14);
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
