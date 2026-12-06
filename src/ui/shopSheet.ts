import type { Board, FrameDims, FrameSpec, Project, ShopAllowances } from '../model/types';
import { computeFrame } from '../calc/frameGeometry';
import { computeCutList, type CutList, type PieceName } from '../calc/cutList';
import { planLumber, type LumberPlan } from '../calc/lumber';
import { formatInches, formatSize } from '../units';
import { APP_VERSION } from '../version';
import { button, el } from './fields';
import { renderLumberForm } from './lumberForm';

const f = (x: number) => formatInches(x, { decimal: true });
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "Walnut" for a single board, "Walnut #2" when the entry has several copies. */
const boardName = (b: Board | undefined, copy: number) =>
  !b ? `Board #${copy + 1}` : b.count > 1 ? `${b.label} #${copy + 1}` : b.label;
const VIEW_W = 700;
const PAD = 4;

/**
 * Board drawn to scale (strips across the width, pieces along each strip).
 * `cut` supplies each piece's long point; without it the stick length is split evenly between its pieces.
 */
export function boardDiagramSvg(board: Board, copy: number, plan: LumberPlan, allow: ShopAllowances, cut?: CutList): string {
  const scale = VIEW_W / board.length;
  const boardH = board.width * scale;
  const F = cut?.faceWidth ?? 0;
  const k = allow.sawKerf * Math.SQRT2;
  const stripH = plan.stripWidth * scale;
  const pieceH = Math.max(0, plan.stripWidth - allow.widthPerStrip) * scale;
  const out: string[] = [];
  out.push(`<svg class="board-diagram" xmlns="http://www.w3.org/2000/svg" viewBox="${-PAD} ${-PAD} ${VIEW_W + 2 * PAD} ${boardH + 2 * PAD}" role="img" aria-label="${esc(board.label)} copy ${copy + 1} cutting diagram">`);
  out.push(`<rect x="0" y="0" width="${VIEW_W}" height="${boardH.toFixed(2)}" fill="#fff" stroke="#000" stroke-width="1"/>`);
  const mine = plan.sticks.filter((s) => s.boardId === board.id && s.boardCopy === copy);
  const strips = [...new Set(mine.map((s) => s.strip))].sort((a, b) => a - b);
  for (const strip of strips) {
    const y = strip * (plan.stripWidth + allow.ripKerf) * scale;
    out.push(`<rect class="strip" data-strip="${strip}" x="0" y="${y.toFixed(2)}" width="${VIEW_W}" height="${stripH.toFixed(2)}" fill="#f2f2f2" stroke="#666" stroke-width=".6" stroke-dasharray="3 2"/>`);
    let x = 0;
    for (const stick of mine.filter((s) => s.strip === strip)) {
      let px = x + allow.endTrim;
      stick.pieces.forEach((name: PieceName, i) => {
        const cp = cut?.pieces.find((p) => p.name === name);
        const L = cp?.longPoint ?? stick.finalLength / stick.pieces.length;
        const inset = Math.min(F, L / 2);
        const x0 = px * scale;
        const x1 = (px + L) * scale;
        const d = inset * scale;
        const top = y + (stripH - pieceH) / 2;
        const bot = top + pieceH;
        const longTop = i % 2 === 0;
        const pts = longTop
          ? [[x0, top], [x1, top], [x1 - d, bot], [x0 + d, bot]]
          : [[x0 + d, top], [x1 - d, top], [x1, bot], [x0, bot]];
        out.push(`<polygon data-piece="${name}" points="${pts.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ')}" fill="#fff" stroke="#000" stroke-width=".8"/>`);
        const label = cp ? `${cap(name)} ${formatInches(L)}` : cap(name);
        out.push(`<text x="${((x0 + x1) / 2).toFixed(2)}" y="${(top + pieceH / 2).toFixed(2)}" font-size="${Math.max(5, Math.min(9, pieceH * 0.5)).toFixed(1)}" text-anchor="middle" dominant-baseline="central" fill="#000">${esc(label)}</text>`);
        px += L + k;
      });
      x += stick.roughLength;
    }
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

function roughStockBody(project: Project, cut: CutList, lumber: LumberPlan): HTMLElement {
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
  for (const { board, copy } of copies.values()) {
    const fig = el('figure', 'board-figure');
    const cap2 = el('figcaption', '', `${board.label}, board ${copy + 1} of ${board.count}: ${f(board.width)} wide × ${f(board.length)} long × ${f(board.roughThickness)} thick`);
    const holder = el('div', 'board-svg');
    holder.innerHTML = boardDiagramSvg(board, copy, lumber, project.allowances, cut);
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
  const stickRows = (cut.sticks.length ? cut.sticks : []).map((s, i) => [
    `Stick ${i + 1}`, d(s.length), s.pieces.map(cap).join(', '),
  ]);
  const milled = sec('2 Milled stick',
    el('p', 'sheet-note', `Final stick: ${d(cut.faceWidth)} face width × ${d(cut.depth)} depth.`),
    table(['Stick', 'Final length', 'Pieces'], stickRows));
  if (lumber.sticks.length) {
    milled.append(el('h3', '', 'As planned from your boards'),
      table(['Board', 'Strip', 'Final length', 'Rough length', 'Pieces'], lumber.sticks.map((s) => [
        boardName(project.boards.find((b) => b.id === s.boardId), s.boardCopy),
        String(s.strip + 1), d(s.finalLength), d(s.roughLength), s.pieces.map(cap).join(', '),
      ])));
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
    pkgRows.push(
      ['Mat outer cut size', formatSize(pk, { decimal: true })],
      ['Mat window size', formatSize(dims.matWindow, { decimal: true })],
      ['Mat window offset, top', d(o.top)], ['Mat window offset, bottom', d(o.bottom)],
      ['Mat window offset, sides', d(o.left)],
    );
    if (o.left !== o.right) pkgRows.push(['Mat window offset, right', d(o.right)]);
  }
  pkgRows.push(['Package stack', d(dims.stack)], ['Rabbet depth', d(dims.rabbetDepth)]);
  const pkg = sec('5 Package', kv(pkgRows));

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
  const body = roughStockBody(project, cut, lumber);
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
    overlay.remove();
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
  document.body.append(overlay);
  document.addEventListener('keydown', onKey);
  current = { overlay, close };
  closeBtn.focus();
  return close;
}
