import { describe, it, expect, afterEach } from 'vitest';
import { openShopSheetView } from '../src/ui/shopSheet';
import { pdfFileName, sheetPdf } from '../src/ui/sheetPdf';
import { defaultFrame, defaultProject } from '../src/model/defaults';
import type { jsPDF } from 'jspdf';

let close = () => {};
afterEach(() => { close(); document.body.innerHTML = ''; });

function open(frames = 1) {
  const project = defaultProject('wall');
  project.name = 'Landscapes';
  Object.assign(project.frames[0], { name: 'Landscape 1' });
  Object.assign(project.frames[0].art, { width: 42, height: 30 });
  while (project.frames.length < frames) project.frames.push({ ...defaultFrame(), id: `f${project.frames.length}`, name: `Extra ${project.frames.length}` });
  project.boards = [{ id: 'b1', label: 'Board 1', nominal: '5/4', roughThickness: 1.25, width: 6, length: 97, count: frames }];
  close = openShopSheetView({ project, frame: project.frames[0], onChange: () => {} });
  return document.querySelector<HTMLElement>('.shop-sheet')!;
}
/** The text drawn on each page (jsPDF keeps page content as plain operators until it is saved). */
const pages = (doc: jsPDF): string[] => (doc.internal as unknown as { pages: string[][] }).pages.slice(1)
  .map((ops) => [...ops.join('\n').matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[1].replace(/\\(.)/g, '$1')).join(' | '));

describe('sheet PDF', () => {
  it('fits one frame on two pages, starting the lumber on page 1', async () => {
    const p = pages(await sheetPdf(open()));
    expect(p).toHaveLength(2);
    expect(p[0]).toContain('Shop sheet: Landscape 1');
    expect(p[0]).toContain('Enough lumber');
    expect(p[0]).toContain('Page 1 of 2');
    expect(p[1]).toContain('6 Summary');
  });

  it('holds every table cell of the sheet and lists the boards instead of the form', async () => {
    const sheet = open();
    const all = pages(await sheetPdf(sheet)).join(' | ').replace(/ \| /g, ' ');
    for (const c of sheet.querySelectorAll('td')) {
      for (const word of c.textContent!.split(' ')) expect(all).toContain(word);
    }
    expect(all).toContain('Rough thickness');
    expect(all).not.toContain('Remove');
  });

  it('runs a long All frames plan over pages, repeating the table header', async () => {
    const sheet = open(26);
    [...document.querySelectorAll<HTMLButtonElement>('.sheet-views button')][1].click();
    const p = pages(await sheetPdf(sheet));
    expect(p.length).toBeGreaterThan(2);
    expect(p.filter((t) => t.includes('Rip width')).length).toBeGreaterThan(1);
    for (const t of p) expect(t.split(' | ').length).toBeGreaterThan(5); // no near-empty page
  });

  it('makes a safe file name', () => {
    expect(pdfFileName('Smith: 16/20 - "A"')).toBe('Smith 16 20 - A.pdf');
    expect(pdfFileName(' / ')).toBe('Shop sheet.pdf');
  });
});
