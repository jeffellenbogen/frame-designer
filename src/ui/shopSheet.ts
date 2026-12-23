import type { FrameDims, FrameSpec, Project } from '../model/types';
import { computeFrame } from '../calc/frameGeometry';
import { computeCutList, type CutList } from '../calc/cutList';
import { planLumber, type LumberPlan } from '../calc/lumber';
import { formatInches, formatSize } from '../units';
import { APP_VERSION } from '../version';
import { button, el, openOverlay } from './fields';
import { renderLumberForm } from './lumberForm';
import { allFrames, boardFigures, boardName, cap, f, kv, leftoverTable, sec, stockTables, table } from './sheetParts';
import { saveSheetPdf } from './sheetPdf';
import { planAllFrames, renderAllFramesSheet } from './allFramesSheet';

export { boardDiagramSvg } from './sheetParts';

/** Design warnings at the top of the sheet; any error gets a prominent "do not cut" block. */
function designWarnings(dims: FrameDims): HTMLElement {
  const root = el('div', 'sheet-design');
  const errors = dims.warnings.filter((w) => w.level === 'error');
  const warns = dims.warnings.filter((w) => w.level !== 'error');
  if (errors.length) {
    const block = el('div', 'sheet-errors');
    block.setAttribute('role', 'alert');
    const ul = el('ul', 'sheet-list');
    errors.forEach((w) => ul.append(el('li', '', w.message)));
    block.append(el('p', 'sheet-errors-title', 'Do not cut: this design has errors'), ul);
    root.append(block);
  }
  if (warns.length) {
    const block = el('div', 'sheet-design-warnings');
    const ul = el('ul', 'sheet-list');
    warns.forEach((w) => ul.append(el('li', '', w.message)));
    block.append(el('p', 'sheet-design-warnings-title', 'Design warnings'), ul);
    root.append(block);
  }
  return root;
}

/** How the project's frames do together, shown on a one-frame sheet. */
export interface SharedVerdict { frames: number; enough: boolean; gaveUp: boolean }

function roughStockBody(project: Project, lumber: LumberPlan, shared?: SharedVerdict): HTMLElement {
  const root = el('div', 'sheet-s1-body');
  const verdict = el('p', `sheet-verdict ${lumber.enough ? 'ok' : 'short'}`, lumber.enough ? 'Enough lumber' : 'Not enough lumber');
  root.append(verdict);
  if (shared && project.boards.length) {
    root.append(el('p', `sheet-shared ${shared.enough ? 'ok' : 'short'}`,
      `This plan gives this frame all your boards. ${cap(allFrames(shared.frames))} together: ${shared.enough ? 'enough lumber' : shared.gaveUp ? 'no layout found' : 'not enough lumber'}. Cut from the All frames plan if you're building ${shared.frames === 2 ? 'both' : 'them all'}.`));
  }
  if (lumber.orientation) {
    root.append(el('p', 'sheet-note', `Orientation: ${lumber.orientation === 'face' ? 'face (flat)' : 'edge'}. Rough thickness needed ${f(lumber.requiredThickness)}, strip width ${f(lumber.stripWidth)}.`));
  }
  if (lumber.shortfall.length) {
    const ul = el('ul', 'sheet-list sheet-shortfall');
    lumber.shortfall.forEach((s) => ul.append(el('li', '', s)));
    root.append(ul);
  }
  if (lumber.warnings.length) {
    const ul = el('ul', 'sheet-list sheet-warnings');
    lumber.warnings.forEach((s) => ul.append(el('li', '', s)));
    root.append(ul);
  }
  boardFigures(root, project.boards, lumber);
  if (lumber.sticks.length) {
    root.append(el('p', 'sheet-note', `Board feet: ${lumber.boardFeet.toFixed(2)}`));
    leftoverTable(root, project.boards, lumber.leftovers);
  }
  return root;
}

function restSections(project: Project, frame: FrameSpec, dims: FrameDims, cut: CutList, lumber: LumberPlan): HTMLElement {
  const root = el('div', 'sheet-rest');
  const d = (n: number) => f(n);
  const ideal = cut.sticks.map((s) => formatInches(s.length));
  const milled = sec('2 Milled stick',
    el('p', 'sheet-note', `Final stick: ${d(cut.faceWidth)} face width × ${d(cut.depth)} depth.`));
  if (lumber.enough && lumber.sticks.length) {
    if (lumber.sticks.length > cut.sticks.length) {
      const need = ideal.length === 1 ? `one ${ideal[0]} stick` : `${ideal.length} sticks (${ideal.join(', ')})`;
      milled.append(el('p', 'sheet-note', `The frame needs ${need} for continuous grain; your boards split it as below.`));
    }
    milled.append(table(['Board', 'Strip', 'Final length', 'Rough length', 'Pieces'], lumber.sticks.map((s) => [
      boardName(project.boards.find((b) => b.id === s.boardId), s.boardCopy),
      String(s.strip + 1), d(s.finalLength), d(s.roughLength), s.pieces.map(cap).join(', '),
    ])));
  } else {
    if (lumber.sticks.length) {
      milled.append(el('p', 'sheet-note', "Your boards can't supply every piece yet (see section 1), so this is the ideal stick."));
    }
    milled.append(table(['Stick', 'Final length', 'Pieces'],
      cut.sticks.map((s, i) => [`Stick ${i + 1}`, d(s.length), s.pieces.map(cap).join(', ')])));
  }

  const rabbet = sec('3 Rabbet (table saw)',
    table(['Cut', 'Setup', 'Blade height', 'Fence to near side of blade'],
      cut.rabbetCuts.map((c) => [`Cut ${c.step}`, c.setup, d(c.bladeHeight), d(c.fenceToNearSideOfBlade)])),
    el('p', 'sheet-note', 'Verify both settings on a test piece before cutting your stock.'));

  const miters = sec('4 Miters',
    table(['Piece', 'Long point', 'At rabbet', 'At sight'],
      cut.pieces.map((p) => [cap(p.name), d(p.longPoint), d(p.atRabbet), d(p.atSight)])),
    el('p', 'sheet-note', `Cut order: ${cut.pieces.map((p) => p.name).join(', ')}.`));

  const pk = dims.package;
  const pkgRows: [string, string][] = [
    ['Glass cut size', formatSize(pk, { decimal: true })],
    ['Backing cut size', formatSize(pk, { decimal: true })],
  ];
  if (dims.matWindow && dims.matWindowOffset) {
    const o = dims.matWindowOffset;
    const t = dims.layers.mat ?? 0;
    const back = { width: Math.max(0, dims.matWindow.width - 2 * t), height: Math.max(0, dims.matWindow.height - 2 * t) };
    pkgRows.push(
      ['Mat outer cut size', formatSize(pk, { decimal: true })],
      ['Mat window, front face', formatSize(dims.matWindow, { decimal: true })],
      ['Mat window, back (45° bevel)', formatSize(back, { decimal: true })],
      ['Mat window offset, top', d(o.top)], ['Mat window offset, bottom', d(o.bottom)],
      ['Mat window offset, sides', d(o.left)],
    );
    if (o.left !== o.right) pkgRows.push(['Mat window offset, right', d(o.right)]);
  }
  pkgRows.push(['Package stack', d(dims.stack)], ['Rabbet depth', d(dims.rabbetDepth)]);
  const pkg = sec('5 Package', kv(pkgRows));
  if (dims.matWindow) {
    pkg.append(el('p', 'sheet-note', `Mat window offsets are to the front face. A 45° bevel makes the opening at the back smaller by the mat thickness, ${d(dims.layers.mat ?? 0)}, on every side; for a square cut, use the front face size.`));
  }

  const summary = sec('6 Summary', kv([
    ['Outer size', formatSize(dims.outer, { decimal: true })],
    ['Sight opening', formatSize(dims.sight, { decimal: true })],
    ['Rabbet width × depth', `${d(frame.moulding.rabbetWidth)} × ${d(dims.rabbetDepth)}`],
  ]));
  root.append(milled, rabbet, miters, pkg, summary);
  return root;
}

/**
 * The printable shop sheet. `lumberForm` (built once by the view) goes in section 1;
 * without it the section shows only the computed results.
 */
export function renderShopSheet(project: Project, frame: FrameSpec, dims: FrameDims, cut: CutList, lumber: LumberPlan, lumberForm?: HTMLElement, shared?: SharedVerdict): HTMLElement {
  const root = el('article', 'shop-sheet');
  const head = el('header', 'sheet-head');
  head.dataset.region = 'head';
  head.append(el('h1', '', `Shop sheet: ${frame.name || 'Untitled'}`), el('p', 'sheet-sub', project.name));

  const design = designWarnings(dims);
  design.dataset.region = 'design';

  const s1 = el('section', 'sheet-section sheet-long');
  s1.append(el('h2', '', '1 Rough stock'));
  const slot = el('div', 'sheet-form-slot');
  slot.dataset.region = 'form';
  if (lumberForm) slot.append(lumberForm);
  const body = roughStockBody(project, lumber, shared);
  body.dataset.region = 's1-body';
  s1.append(slot, stockTables(project), body);

  const rest = restSections(project, frame, dims, cut, lumber);
  rest.dataset.region = 'rest';

  const foot = el('footer', 'sheet-foot');
  foot.dataset.region = 'foot';
  foot.append(el('span', '', `${project.name} · ${frame.name || 'Untitled'} · ${new Date().toLocaleDateString()} · Frame Designer v${APP_VERSION}`));
  root.append(head, design, s1, rest, foot);
  return root;
}

/** Swap every region of `old` for the one in `next`, except the lumber form (so typing keeps focus). */
function refreshRegions(old: HTMLElement, next: HTMLElement): void {
  for (const r of old.querySelectorAll<HTMLElement>('[data-region]')) {
    const name = r.dataset.region;
    if (name === 'form') continue;
    const n = next.querySelector<HTMLElement>(`[data-region="${name}"]`);
    if (n) r.replaceWith(n);
  }
}

export interface ShopSheetDeps {
  project: Project;
  frame: FrameSpec;
  /** Called after a lumber edit mutated the project (schedule the app's save). */
  onChange: () => void;
}

let current: { overlay: HTMLElement; close: () => void } | null = null;

/** Escape in a field belongs to the field (it reverts the value), so it must not also close the sheet. */
function isField(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.matches('input, select, textarea') || t.isContentEditable);
}

/**
 * Full-screen overlay holding the sheet, with Print and Close. Returns a function that closes it.
 * Only one sheet is open at a time: a second call returns the open sheet's close function.
 */
export function openShopSheetView(deps: ShopSheetDeps): () => void {
  if (current?.overlay.isConnected) return current.close;
  const { project, frame } = deps;
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const overlay = el('div', 'shop-sheet-overlay');
  const bar = el('div', 'sheet-bar');
  const close = () => {
    if (current?.close !== close) return;
    current = null;
    release();
    document.removeEventListener('keydown', onKey);
    if (opener?.isConnected) opener.focus();
  };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !isField(e.target)) close(); };
  const closeBtn = button('Close', close);
  const pdfBtn = button('Save PDF', async () => {
    pdfBtn.disabled = true;
    pdfBtn.textContent = 'Saving…';
    const what = view === 'all' ? 'All frames' : frame.name || 'Untitled';
    try {
      await saveSheetPdf(sheet, `${project.name} - ${what}`);
      pdfBtn.textContent = 'Save PDF';
    } catch {
      pdfBtn.textContent = "Couldn't save, try again";
    }
    pdfBtn.disabled = false;
  }, 'btn btn-primary');
  bar.append(pdfBtn, button('Print', () => window.print()), closeBtn);

  // With several frames, the sheet can also show all of them on the same boards.
  const several = project.frames.length > 1;
  let view: 'frame' | 'all' = 'frame';
  const compute = () => {
    const dims = computeFrame(frame);
    const cut = computeCutList(frame, dims, project.allowances, project.sticks);
    return { dims, cut, lumber: planLumber(cut, project.boards, project.allowances, project.orientation, project.sticks) };
  };
  const draw = (withForm?: HTMLElement): HTMLElement => {
    const all = several ? planAllFrames(project) : null;
    if (view === 'all' && all) return renderAllFramesSheet(project, all);
    const c = compute();
    return renderShopSheet(project, frame, c.dims, c.cut, c.lumber, withForm,
      all ? { frames: project.frames.length, enough: all.plan.enough, gaveUp: all.plan.gaveUp } : undefined);
  };
  const form = renderLumberForm(project, () => {
    refreshRegions(sheet, draw());
    deps.onChange();
  });
  if (several) {
    const seg = el('div', 'seg seg-small sheet-views');
    const views = ([['frame', 'This frame'], ['all', 'All frames']] as const).map(([v, label]) => {
      const b = button(label, () => {
        view = v;
        mark();
        refreshRegions(sheet, draw());
      }, 'seg-btn');
      return { v, b };
    });
    const mark = () => views.forEach(({ v, b }) => {
      b.classList.toggle('active', v === view);
      b.setAttribute('aria-pressed', String(v === view));
    });
    mark();
    seg.append(...views.map(({ b }) => b));
    bar.prepend(seg);
  }
  const sheet = draw(form);
  const page = el('div', 'sheet-page');
  page.append(sheet);
  overlay.append(bar, page);
  const release = openOverlay(overlay);
  document.addEventListener('keydown', onKey);
  current = { overlay, close };
  closeBtn.focus();
  return close;
}
