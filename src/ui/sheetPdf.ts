import type { jsPDF } from 'jspdf';

/**
 * Draws a rendered shop sheet as a Letter-size PDF: real text and line drawings, read from the sheet's own
 * elements, so the file always says what the screen says. Sizes are in points.
 */
const PAGE_W = 612;
const PAGE_H = 792;
const M = 40;
const W = PAGE_W - 2 * M;
/** Lowest point content may reach; the page footer sits below it. */
const BOTTOM = PAGE_H - M - 14;
const LINE = 1.25;
const PAD_X = 5;
const PAD_Y = 2.5;
const TABLE_FONT = 8.5;

/** Something with a known height, drawn at a given top edge. `keep`: never the last thing on a page. */
interface Block { height: number; draw: (y: number) => void; keep?: boolean }

/** The PDF's built-in fonts cover Western European text only. */
const CP1252_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const clean = (s: string | null): string => [...(s ?? '').normalize('NFC')]
  .map((c) => ((c >= ' ' && c <= '~') || (c >= '\u00a0' && c <= '\u00ff') || CP1252_EXTRA.includes(c) ? c : /\s/.test(c) ? ' ' : '?')).join('');

function textBlock(doc: jsPDF, text: string, o: { size: number; bold?: boolean; before?: number; after?: number; rule?: boolean; bullet?: boolean; keep?: boolean }): Block {
  const font = () => { doc.setFont('helvetica', o.bold ? 'bold' : 'normal').setFontSize(o.size).setTextColor(0); };
  font();
  const indent = o.bullet ? 12 : 0;
  const lines: string[] = doc.splitTextToSize(clean(text), W - indent);
  const before = o.before ?? 0;
  const body = lines.length * o.size * LINE;
  return {
    height: before + body + (o.after ?? 3), keep: o.keep,
    draw: (y) => {
      font();
      lines.forEach((l, i) => doc.text(l, M + indent, y + before + o.size * (0.95 + i * LINE)));
      if (o.bullet) doc.text('•', M + 3, y + before + o.size * 0.95);
      if (o.rule) doc.setDrawColor(0).setLineWidth(1.2).line(M, y + before + body + 1, M + W, y + before + body + 1);
    },
  };
}

/** One block per row, plus a way to repeat the header at the top of a new page. */
function tableBlocks(doc: jsPDF, t: HTMLTableElement): { rows: Block[]; header: Block | null } {
  const trs = [...t.querySelectorAll('tr')];
  const cells = trs.map((tr) => [...tr.children].map((c) => ({ text: clean(c.textContent), bold: c.tagName === 'TH' })));
  const set = (bold: boolean) => doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(TABLE_FONT).setTextColor(0);
  const cols = Math.max(...cells.map((r) => r.length));
  const natural = Array.from({ length: cols }, (_, i) => Math.max(...cells.map((r) => {
    if (!r[i]) return 0;
    set(r[i].bold);
    return doc.getTextWidth(r[i].text) + 2 * PAD_X + 1;
  })));
  const sum = natural.reduce((a, b) => a + b, 0);
  let widths = natural.map((w) => w + (W - sum) / cols);
  if (sum > W) {
    // Too wide: columns under an even share keep their size, the rest split what's left.
    const share = W / cols;
    const small = natural.filter((w) => w <= share).reduce((a, b) => a + b, 0);
    const big = natural.filter((w) => w > share).reduce((a, b) => a + b, 0);
    widths = natural.map((w) => (w <= share ? w : (w / big) * (W - small)));
  }
  if (t.classList.contains('sheet-kv')) widths = [W * 0.4, W * 0.6];

  const rows = cells.map((row, r): Block => {
    const wrapped = row.map((c, i) => { set(c.bold); return doc.splitTextToSize(c.text, widths[i] - 2 * PAD_X) as string[]; });
    const height = Math.max(...wrapped.map((l) => l.length)) * TABLE_FONT * LINE + 2 * PAD_Y;
    const isHead = !!trs[r].closest('thead');
    return {
      height, keep: isHead,
      draw: (y) => {
        let x = M;
        row.forEach((c, i) => {
          doc.setDrawColor(136).setLineWidth(0.5).setFillColor('#eee');
          doc.rect(x, y, widths[i], height, isHead ? 'FD' : 'S');
          set(c.bold);
          wrapped[i].forEach((l, k) => doc.text(l, x + PAD_X, y + PAD_Y + TABLE_FONT * (0.95 + k * LINE)));
          x += widths[i];
        });
      },
    };
  });
  return { rows, header: trs[0]?.closest('thead') ? rows[0] : null };
}

/** The board diagrams use only rects, polygons and text, so they are redrawn as lines rather than a picture. */
function svgBlock(doc: jsPDF, svg: SVGSVGElement): Block {
  const [vx, vy, vw, vh] = svg.getAttribute('viewBox')!.split(/\s+/).map(Number);
  const k = W / vw;
  return {
    height: vh * k + 8,
    draw: (top) => {
      const X = (x: number) => M + (x - vx) * k;
      const Y = (y: number) => top + (y - vy) * k;
      for (const e of svg.querySelectorAll('rect, polygon, text')) {
        if (e.closest('defs')) continue;
        const a = (name: string) => Number(e.getAttribute(name) ?? 0);
        if (e.tagName === 'text') {
          const size = a('font-size') * k;
          doc.setFont('helvetica', e.getAttribute('font-weight') ? 'bold' : 'normal').setFontSize(size).setTextColor(0);
          const text = clean(e.textContent);
          const middle = e.getAttribute('text-anchor') === 'middle';
          if (e.getAttribute('paint-order')) { // the white halo that keeps text readable over the hatching
            const w = doc.getTextWidth(text) + 6;
            doc.setFillColor('#fff').rect(X(a('x')) - w / 2, Y(a('y')) - size * 0.6, w, size * 1.2, 'F');
          }
          doc.text(text, X(a('x')), Y(a('y')) + size * 0.35, { align: middle ? 'center' : 'left' });
          continue;
        }
        const fill = e.getAttribute('fill') ?? '#fff';
        const hatched = fill.startsWith('url');
        doc.setFillColor(hatched ? '#fff' : fill).setDrawColor(e.getAttribute('stroke') ?? '#000').setLineWidth(a('stroke-width') * k);
        const dash = e.getAttribute('stroke-dasharray');
        doc.setLineDashPattern(dash ? dash.split(/\s+/).map((d) => Number(d) * k) : [], 0);
        if (e.tagName === 'rect') {
          const [x, y, w, h] = [X(a('x')), Y(a('y')), a('width') * k, a('height') * k];
          doc.rect(x, y, w, h, 'FD');
          if (hatched) {
            doc.setDrawColor(153).setLineWidth(0.5);
            for (let s = -h; s < w; s += 8) { // 45° lines, cut off at the rectangle's sides
              const from = Math.max(0, s);
              const to = Math.min(w, s + h);
              if (to > from) doc.line(x + from, y + h - (from - s), x + to, y + h - (to - s));
            }
            doc.setDrawColor(0).setLineWidth(k).rect(x, y, w, h, 'S');
          }
        } else {
          const pts = e.getAttribute('points')!.trim().split(/\s+/).map((p) => p.split(',').map(Number));
          const deltas = pts.slice(1).map((p, i) => [(p[0] - pts[i][0]) * k, (p[1] - pts[i][1]) * k]);
          doc.lines(deltas, X(pts[0][0]), Y(pts[0][1]), [1, 1], 'FD', true);
        }
        doc.setLineDashPattern([], 0);
      }
    },
  };
}

/** Lays the sheet out on pages and returns the PDF. */
export async function sheetPdf(sheet: HTMLElement): Promise<jsPDF> {
  const { jsPDF: Pdf } = await import('jspdf'); // loaded on first use: most visits never need it
  const doc = new Pdf({ unit: 'pt', format: 'letter' });
  let y = M;
  const newPage = () => { doc.addPage(); y = M; };
  const put = (b: Block) => { b.draw(y); y += b.height; };
  const room = (h: number) => y + h <= BOTTOM;

  type Item = Block & { header?: Block | null };
  function collect(node: Element, out: Item[]): Item[] {
    const text = node.textContent ?? '';
    const cls = node.classList;
    if ((node as HTMLElement).dataset?.region === 'form' || cls.contains('sheet-foot')) return out;
    if (node instanceof SVGSVGElement) out.push(svgBlock(doc, node));
    else if (node instanceof HTMLTableElement) {
      const { rows, header } = tableBlocks(doc, node);
      rows.forEach((r) => out.push({ ...r, header: r === header ? null : header }));
      out.push({ height: 6, draw: () => {} });
    } else if (node.tagName === 'H1') out.push(textBlock(doc, text, { size: 16, bold: true, after: 0 }));
    else if (node.tagName === 'H2') out.push(textBlock(doc, text, { size: 12, bold: true, before: 9, after: 6, rule: true, keep: true }));
    else if (node.tagName === 'H3') out.push(textBlock(doc, text, { size: 9.5, bold: true, before: 3, keep: true }));
    else if (node.tagName === 'LI') out.push(textBlock(doc, text, { size: 9, bullet: true, bold: !!node.closest('.sheet-errors') }));
    else if (cls.contains('sheet-errors-title')) out.push(textBlock(doc, text.toUpperCase(), { size: 13, bold: true, before: 6, keep: true }));
    else if (cls.contains('sheet-verdict')) out.push(textBlock(doc, text, { size: 12, bold: true, before: 3, keep: true }));
    else if (node.tagName === 'P' || node.tagName === 'FIGCAPTION') {
      const bold = cls.contains('sheet-shared') || cls.contains('sheet-design-warnings-title');
      out.push(textBlock(doc, text, { size: 9, bold, keep: node.tagName === 'FIGCAPTION' || cls.contains('sheet-design-warnings-title') }));
    } else for (const c of node.children) collect(c, out);
    return out;
  }

  function flow(items: Item[]): void {
    items.forEach((item, i) => {
      // A heading moves along with whatever follows it.
      let need = item.height;
      for (let j = i; items[j].keep && items[j + 1]; j++) need += items[j + 1].height;
      if (!room(need) && y > M) {
        newPage();
        if (item.header) put(item.header);
      }
      put(item);
    });
  }

  const sections = [...sheet.querySelectorAll('.sheet-section')];
  const inSection = (e: Element) => sections.some((s) => s.contains(e));
  const walk = (node: Element): void => {
    if (sections.includes(node)) {
      const items = collect(node, []);
      const total = items.reduce((n, b) => n + b.height, 0);
      if (!node.classList.contains('sheet-long') && !room(total) && total <= BOTTOM - M) newPage();
      flow(items);
    } else if (!inSection(node) && node.querySelector('.sheet-section')) for (const c of node.children) walk(c);
    else flow(collect(node, []));
  };
  walk(sheet);

  const foot = clean(sheet.querySelector('.sheet-foot')?.textContent ?? '');
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(60);
    doc.text(foot, M, PAGE_H - M + 4, { maxWidth: W - 70 });
    doc.text(`Page ${p} of ${pages}`, M + W, PAGE_H - M + 4, { align: 'right' });
  }
  return doc;
}

/** A name every file system accepts. */
export const pdfFileName = (name: string): string => `${name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Shop sheet'}.pdf`;

export async function saveSheetPdf(sheet: HTMLElement, name: string): Promise<void> {
  const doc = await sheetPdf(sheet);
  doc.setProperties({ title: name });
  doc.save(pdfFileName(name));
}
