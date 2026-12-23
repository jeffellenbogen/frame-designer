import type { Board, Project } from '../model/types';
import type { Leftover, PlannedStick } from '../calc/lumber';
import { formatInches } from '../units';
import { el } from './fields';

/** Pieces shared by the one-frame shop sheet and the All frames sheet. */
export const f = (x: number) => formatInches(x, { decimal: true });
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "Walnut" for a single board, "Walnut #2" when the entry has several copies. */
export const boardName = (b: Board | undefined, copy: number) =>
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

/** What the diagram draws; `tag` marks whose piece it is when a board holds several frames. */
export interface DiagramPlan { sticks: (PlannedStick & { tag?: string })[]; leftovers: Leftover[] }

/**
 * Schematic cutting diagram for one board copy, drawn only from the lumber plan's piece positions.
 * Length is to scale across the page; each used strip is its own fixed-height row, and the
 * leftover width is a hatched row. Every piece's long edge (outer edge) is up and its short edge
 * (rabbet side) is down.
 */
export function boardDiagramSvg(board: Board, copy: number, plan: DiagramPlan): string {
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
        out.push(`<text x="${cx}" y="${n(y + ROW_H / 2 - 7)}" font-size="${FONT}" font-weight="700" text-anchor="middle" dominant-baseline="central" fill="#000">${esc(stick.tag ? `${stick.tag} ${cap(p.name)}` : cap(p.name))}</text>`);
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

export function table(head: string[], rows: string[][], cls = ''): HTMLTableElement {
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

export function kv(rows: [string, string][]): HTMLTableElement {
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

export function sec(title: string, ...kids: Node[]): HTMLElement {
  const s = el('section', 'sheet-section');
  s.append(el('h2', '', title), ...kids);
  return s;
}

/** A captioned diagram for every board copy the plan uses. */
export function boardFigures(root: HTMLElement, boards: Board[], plan: DiagramPlan): void {
  const copies = new Map<string, { board: Board; copy: number }>();
  for (const s of plan.sticks) {
    const board = boards.find((b) => b.id === s.boardId);
    if (board) copies.set(`${s.boardId}#${s.boardCopy}`, { board, copy: s.boardCopy });
  }
  if (copies.size) {
    root.append(el('p', 'sheet-note', 'Diagrams: length is to scale; strip rows are not. Each piece is labeled with its long point; its long edge is the outer edge and its short edge is the rabbet side.'));
  }
  for (const { board, copy } of copies.values()) {
    const fig = el('figure', 'board-figure');
    const cap2 = el('figcaption', '', `${board.label}, board ${copy + 1} of ${board.count}: ${f(board.width)} wide × ${f(board.length)} long × ${f(board.roughThickness)} thick`);
    const holder = el('div', 'board-svg');
    holder.innerHTML = boardDiagramSvg(board, copy, plan);
    fig.append(cap2, holder);
    root.append(fig);
  }
}

export function leftoverTable(root: HTMLElement, boards: Board[], leftovers: Leftover[]): void {
  if (!leftovers.length) return;
  const rows = leftovers.map((l) => {
    const b = boards.find((x) => x.id === l.boardId);
    return [boardName(b, l.boardCopy), f(Math.max(0, l.widthLeft)), l.stripLengthLeft.map((x) => f(x)).join(', ')];
  });
  root.append(el('h3', '', 'Leftovers'), table(['Board', 'Width left', 'Length left per strip'], rows));
}

/** "both frames", "all 5 frames". */
export const allFrames = (n: number): string => (n === 2 ? 'both frames' : `all ${n} frames`);

/** Boards, allowances and milling choices as compact tables: what paper and PDF show in place of the lumber form. */
export function stockTables(project: Project): HTMLElement {
  const root = el('div', 'sheet-stock');
  root.dataset.region = 'stock';
  if (project.boards.length) {
    root.append(table(['Board', 'Nominal', 'Rough thickness', 'Width', 'Length', 'Count'], project.boards.map((b) => [
      b.label, b.nominal === 'custom' ? 'Custom' : b.nominal, f(b.roughThickness), f(b.width), f(b.length), String(b.count),
    ])));
  }
  const a = project.allowances;
  root.append(
    table(['Thickness allowance', 'Width per strip', 'Rip kerf', 'Length allowance', 'Saw kerf', 'End trim per end'],
      [[a.thickness, a.widthPerStrip, a.ripKerf, a.length, a.sawKerf, a.endTrim].map((x) => formatInches(x))]),
    el('p', 'sheet-note', `Milling: ${{ auto: 'auto orientation', face: 'face (flat)', edge: 'edge' }[project.orientation]}, ${project.sticks === 2 ? '2 sticks' : '1 stick'}.`),
  );
  return root;
}
