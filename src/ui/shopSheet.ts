import type { Board, FrameDims, FrameSpec, Project } from '../model/types';
import { computeFrame } from '../calc/frameGeometry';
import { computeCutList, type CutList } from '../calc/cutList';
import { planLumber, type LumberPlan } from '../calc/lumber';
import { formatInches, formatSize } from '../units';
import { APP_VERSION } from '../version';
import { button, el, openOverlay } from './fields';
import { renderLumberForm } from './lumberForm';

const f = (x: number) => formatInches(x, { decimal: true });
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "Walnut" for a single board, "Walnut #2" when the entry has several copies. */
const boardName = (b: Board | undefined, copy: number) =>
  !b ? `Board #${copy + 1}` : b.count > 1 ? `${b.label} #${copy + 1}` : b.label;
const VIEW_W = 700;
const PAD = 4;
/** Left margin for the row labels ("Strip 1"). */
const GUTTER = 70;
/** Fixed row heights: rows are schematic, not to scale across the width, so labels stay legible. */
const ROW_H = 44;
const UNUSED_H = 30;
const ROW_GAP = 6;
/** 14 units prints at about 9 pt or more on a letter page. */
const FONT = 14;
/** Fixed visual miter inset: shows which edge is the short (rabbet) side, not the true angle. */
const INSET = 10;

/**
 * Schematic cutting diagram for one board copy, drawn only from the lumber plan's piece positions.
 * Length is to scale across the page; each used strip is its own fixed-height row, and the
 * leftover width is a hatched row. Every piece's long edge (outer edge) is up and its short edge
 * (rabbet side) is down.
 */
export function boardDiagramSvg(board: Board, copy: number, plan: LumberPlan): string {
  const scale = VIEW_W / board.length;
  const mine = plan.sticks.filter((s) => s.boardId === board.id && s.boardCopy === copy);
  const strips = [...new Set(mine.map((s) => s.strip))].sort((a, b) => a - b);
  const leftover = plan.leftovers.find((l) => l.boardId === board.id && l.boardCopy === copy);
  const widthLeft = leftover?.widthLeft ?? 0;
  const hasUnused = widthLeft > 1e-9;
  const height = strips.length * (ROW_H + ROW_GAP) + (hasUnused ? UNUSED_H + ROW_GAP : 0) - ROW_GAP;
  const hatchId = `hatch-${esc(board.id)}-${copy}`;
  const n = (x: number) => x.toFixed(2);
  const out: string[] = [];
  out.push(`<svg class="board-diagram" xmlns="http://www.w3.org/2000/svg" viewBox="${-GUTTER - PAD} ${-PAD} ${GUTTER + VIEW_W + 2 * PAD} ${n(Math.max(height, 0) + 2 * PAD)}" role="img" aria-label="${esc(board.label)} copy ${copy + 1} cutting diagram">`);
  out.push(`<defs><pattern id="${hatchId}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="#999" stroke-width="1.5"/></pattern></defs>`);
  strips.forEach((strip, row) => {
    const y = row * (ROW_H + ROW_GAP);
    out.push(`<text x="${-GUTTER}" y="${n(y + ROW_H / 2)}" font-size="${FONT}" dominant-baseline="central" fill="#000">Strip ${strip + 1}</text>`);
    out.push(`<rect class="strip" data-strip="${strip}" x="0" y="${n(y)}" width="${VIEW_W}" height="${ROW_H}" fill="#fff" stroke="#000" stroke-width="1"/>`);
    for (const stick of mine.filter((s) => s.strip === strip)) {
      out.push(`<rect class="blank" x="${n(stick.offset * scale)}" y="${n(y + 2)}" width="${n(stick.roughLength * scale)}" height="${ROW_H - 4}" fill="#eee" stroke="#666" stroke-width=".6" stroke-dasharray="3 2"/>`);
      for (const p of stick.piecePositions) {
        const x0 = p.start * scale;
        const x1 = (p.start + p.longPoint) * scale;
        const d = Math.min(INSET, (x1 - x0) / 4);
        const top = y + 4;
        const bot = y + ROW_H - 4;
        const pts = [[x0, top], [x1, top], [x1 - d, bot], [x0 + d, bot]];
        out.push(`<polygon data-piece="${p.name}" points="${pts.map((q) => `${n(q[0])},${n(q[1])}`).join(' ')}" fill="#fff" stroke="#000" stroke-width="1"/>`);
        const cx = n((x0 + x1) / 2);
        out.push(`<text x="${cx}" y="${n(y + ROW_H / 2 - 7)}" font-size="${FONT}" font-weight="700" text-anchor="middle" dominant-baseline="central" fill="#000">${esc(cap(p.name))}</text>`);
        out.push(`<text x="${cx}" y="${n(y + ROW_H / 2 + 8)}" font-size="${FONT}" text-anchor="middle" dominant-baseline="central" fill="#000">${esc(formatInches(p.longPoint))}</text>`);
      }
    }
  });
  if (hasUnused) {
    const y = strips.length * (ROW_H + ROW_GAP);
    out.push(`<rect class="unused-width" x="0" y="${n(y)}" width="${VIEW_W}" height="${UNUSED_H}" fill="url(#${hatchId})" stroke="#000" stroke-width="1"/>`);
    out.push(`<text x="${VIEW_W / 2}" y="${n(y + UNUSED_H / 2)}" font-size="${FONT}" text-anchor="middle" dominant-baseline="central" fill="#000" stroke="#fff" stroke-width="4" paint-order="stroke">Unused width ${esc(formatInches(widthLeft))}</text>`);
  }
  out.push('</svg>');
  return out.join('');
}

function table(head: string[], rows: string[][], cls = ''): HTMLTableElement {
  const t = el('table', `sheet-table ${cls}`.trim());
  const thead = el('thead');
  const hr = el('tr');
  head.forEach((h) => hr.append(el('th', '', h)));
  thead.append(hr);
  const tbody = el('tbody');
  for (const r of rows) {
    const tr = el('tr');
    r.forEach((c, i) => tr.append(el(i === 0 ? 'th' : 'td', '', c)));
    tbody.append(tr);
  }
  t.append(thead, tbody);
  return t;
}

function kv(rows: [string, string][]): HTMLTableElement {
  const t = el('table', 'sheet-table sheet-kv');
  const tbody = el('tbody');
  for (const [k2, v] of rows) {
    const tr = el('tr');
    tr.append(el('th', '', k2), el('td', '', v));
    tbody.append(tr);
  }
  t.append(tbody);
  return t;
}

function sec(title: string, ...kids: Node[]): HTMLElement {
  const s = el('section', 'sheet-section');
  s.append(el('h2', '', title), ...kids);
  return s;
}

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

function roughStockBody(project: Project, lumber: LumberPlan): HTMLElement {
  const root = el('div', 'sheet-s1-body');
  const verdict = el('p', `sheet-verdict ${lumber.enough ? 'ok' : 'short'}`, lumber.enough ? 'Enough lumber' : 'Not enough lumber');
  root.append(verdict);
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
  const copies = new Map<string, { board: Board; copy: number }>();
  for (const s of lumber.sticks) {
    const board = project.boards.find((b) => b.id === s.boardId);
    if (board) copies.set(`${s.boardId}#${s.boardCopy}`, { board, copy: s.boardCopy });
  }
  if (copies.size) {
    root.append(el('p', 'sheet-note', 'Diagrams: length is to scale; strip rows are not. Each piece is labeled with its long point; its long edge is the outer edge and its short edge is the rabbet side.'));
  }
  for (const { board, copy } of copies.values()) {
    const fig = el('figure', 'board-figure');
    const cap2 = el('figcaption', '', `${board.label}, board ${copy + 1} of ${board.count}: ${f(board.width)} wide × ${f(board.length)} long × ${f(board.roughThickness)} thick`);
    const holder = el('div', 'board-svg');
    holder.innerHTML = boardDiagramSvg(board, copy, lumber);
    fig.append(cap2, holder);
    root.append(fig);
  }
  if (lumber.sticks.length) {
    root.append(el('p', 'sheet-note', `Board feet: ${lumber.boardFeet.toFixed(2)}`));
    if (lumber.leftovers.length) {
      const rows = lumber.leftovers.map((l) => {
        const b = project.boards.find((x) => x.id === l.boardId);
        return [boardName(b, l.boardCopy), f(Math.max(0, l.widthLeft)), l.stripLengthLeft.map((x) => f(x)).join(', ')];
      });
      root.append(el('h3', '', 'Leftovers'), table(['Board', 'Width left', 'Length left per strip'], rows));
    }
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
export function renderShopSheet(project: Project, frame: FrameSpec, dims: FrameDims, cut: CutList, lumber: LumberPlan, lumberForm?: HTMLElement): HTMLElement {
  const root = el('article', 'shop-sheet');
  const head = el('header', 'sheet-head');
  head.dataset.region = 'head';
  head.append(el('h1', '', `Shop sheet: ${frame.name || 'Untitled'}`), el('p', 'sheet-sub', project.name));

  const design = designWarnings(dims);
  design.dataset.region = 'design';

  const s1 = el('section', 'sheet-section');
  s1.append(el('h2', '', '1 Rough stock'));
  const slot = el('div', 'sheet-form-slot');
  slot.dataset.region = 'form';
  if (lumberForm) slot.append(lumberForm);
  const body = roughStockBody(project, lumber);
  body.dataset.region = 's1-body';
  s1.append(slot, body);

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
  bar.append(button('Print', () => window.print(), 'btn btn-primary'), closeBtn);

  const compute = () => {
    const dims = computeFrame(frame);
    const cut = computeCutList(frame, dims, project.allowances, project.sticks);
    return { dims, cut, lumber: planLumber(cut, project.boards, project.allowances, project.orientation, project.sticks) };
  };
  const form = renderLumberForm(project, () => {
    const c = compute();
    refreshRegions(sheet, renderShopSheet(project, frame, c.dims, c.cut, c.lumber));
    deps.onChange();
  });
  form.querySelectorAll('details').forEach((d) => { d.open = true; }); // collapsed sections would not print
  const c0 = compute();
  const sheet = renderShopSheet(project, frame, c0.dims, c0.cut, c0.lumber, form);
  const page = el('div', 'sheet-page');
  page.append(sheet);
  overlay.append(bar, page);
  const release = openOverlay(overlay);
  document.addEventListener('keydown', onKey);
  current = { overlay, close };
  closeBtn.focus();
  return close;
}
