import type { FrameDims, FrameSpec } from '../model/types';
import { mouldingProfile } from './frameMesh';
import { formatInches } from '../units';

/**
 * The Side close-up: a flat drawing of the cut through the top rail, like a shop drawing.
 * Drawing coordinates are inches: x across the depth (front at 0, back toward the wall at D),
 * u down from the frame's outer top edge.
 */
export type XU = [number, number];
/** poly is empty when the layer starts below the drawn part (the art behind a wide mat reveal). */
export interface SideLayer { name: 'glass' | 'mat' | 'art' | 'backing'; label: string; color: string; poly: XU[]; anchor: XU; x: [number, number] }
export interface SideLayout {
  profile: XU[]; woodTone: string; layers: SideLayer[];
  /** Where the drawn layers stop (a break line), below the rail. */
  uEnd: number;
  /** The area the fitted view shows. */
  fit: { x0: number; x1: number; u0: number; u1: number };
  depth: number; faceWidth: number; stack: number; rabbetDepth: number;
}

const rect = (x0: number, x1: number, u0: number, u1: number): XU[] => [[x0, u0], [x1, u0], [x1, u1], [x0, u1]];

export function sideSectionLayout(spec: FrameSpec, dims: FrameDims): SideLayout {
  const F = Math.max(spec.moulding.faceWidth, 0.25), D = Math.max(spec.moulding.depth, 0.25);
  // Same clamps as the 3D frame, so an impossible rabbet is drawn the same way.
  const R = Math.min(spec.moulding.rabbetWidth, F * 0.9);
  const rd = Math.min(dims.rabbetDepth, D * 0.9);
  const H = dims.outer.height;
  const rim = F - R;
  const ph = Math.min(dims.package.height, Math.max(H - 2 * rim, 0));
  const uPkg = (H - ph) / 2;

  const mat = spec.mat.enabled && dims.matWindow && dims.matWindowOffset && dims.layers.mat !== null;
  const uWin = mat ? (H - dims.package.height) / 2 + dims.matWindowOffset!.top : uPkg;
  const artH = mat ? Math.min(spec.art.height, ph) : ph;
  const uArt = mat ? uWin + dims.matWindow!.height / 2 - artH / 2 : uPkg;
  // Draw down to just below the rail: that's where the stack meets the rabbet. A wide mat reveal puts
  // the window and art further down; zooming out or dragging shows them.
  const uEnd = F + Math.max(F * 0.5, 0.5);
  const cut = (u: number) => Math.min(u, uEnd);

  // The profile is (u, z) with z = 0 at the back; the drawing puts the front on the left.
  const profile = mouldingProfile(F, D, R, rd).map(([u, z]): XU => [D - z, u]);

  const layers: SideLayer[] = [];
  let x = D - rd; // the front of the stack sits against the rabbet's lip
  const add = (name: SideLayer['name'], label: string, color: string, t: number, poly: (x0: number, x1: number) => XU[]) => {
    const x0 = x, x1 = x + t;
    layers.push({ name, label, color, poly: poly(x0, x1), anchor: [(x0 + x1) / 2, uEnd], x: [x0, x1] });
    x = x1;
  };
  if (dims.layers.glass !== null && spec.glass.enabled) {
    add('glass', 'Glass', '#bcd3d6', dims.layers.glass, (a, b) => rect(a, b, uPkg, uEnd));
  }
  if (mat) {
    const t = dims.layers.mat!;
    // 45° bevel: the window is widest at the front face and narrows toward the back.
    add('mat', 'Mat', spec.mat.color, t, (a, b) =>
      uWin >= uEnd ? rect(a, b, uPkg, uEnd) : [[a, uPkg], [b, uPkg], [b, cut(uWin + t)], [a, uWin]]);
  }
  add('art', uArt < uEnd ? 'Art' : 'Art (lower)', '#5f8f6a', dims.layers.art, (a, b) => (uArt < uEnd ? rect(a, b, uArt, uEnd) : []));
  add('backing', 'Backing', '#8a6f4e', dims.layers.backing, (a, b) => rect(a, b, uPkg, uEnd));

  return {
    profile, woodTone: spec.moulding.woodTone, layers, uEnd,
    fit: { x0: -D * 0.35, x1: D * 1.35, u0: -F * 0.08, u1: uEnd },
    depth: D, faceWidth: F, stack: dims.stack, rabbetDepth: dims.rabbetDepth,
  };
}

/** World (inches) to screen pixels: px = (x - x0) * scale, py = (u - u0) * scale. */
export interface SideMap { x0: number; u0: number; scale: number }

const SVG = 'http://www.w3.org/2000/svg';
/** A background-coloured outline under text, so labels stay readable over the drawing when zoomed in. */
const HALO = { stroke: '#ebe6de', 'stroke-width': 3, 'paint-order': 'stroke', 'stroke-linejoin': 'round' };
function node<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, text?: string): SVGElementTagNameMap[K] {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
}

/** Draws the layout into `svg` (w × h pixels). Labels are placed in pixels, so they keep their size when zoomed. */
export function drawSideSection(svg: SVGSVGElement, L: SideLayout, m: SideMap, w: number, h: number): void {
  const px = ([x, u]: XU): XU => [(x - m.x0) * m.scale, (u - m.u0) * m.scale];
  const pts = (poly: XU[]) => poly.map((p) => px(p).map((v) => v.toFixed(2)).join(',')).join(' ');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.replaceChildren();
  const line = '#3a332c';
  svg.append(node('polygon', { points: pts(L.profile), fill: L.woodTone, stroke: line, 'stroke-width': 1.2, 'stroke-linejoin': 'round' }));
  for (const l of L.layers) {
    if (l.poly.length === 0) continue;
    svg.append(node('polygon', { points: pts(l.poly), fill: l.color, stroke: line, 'stroke-width': 0.8, class: `side-${l.name}` }));
  }
  // Break line across the stack: the layers carry on past here.
  const xa = L.layers[0].anchor[0], xb = L.layers[L.layers.length - 1].anchor[0];
  const [ax, ay] = px([xa, L.uEnd]), [bx] = px([xb, L.uEnd]);
  const zig = `M${ax - 6},${ay} L${(ax + bx) / 2 - 3},${ay} l3,-4 l3,8 l3,-4 L${bx + 6},${ay}`;
  svg.append(node('path', { d: zig, fill: 'none', stroke: line, 'stroke-width': 1 }));

  // Labels in a row under the break, in layer order, each with a leader to its layer.
  const font = 11, gap = 6;
  const widths = L.layers.map((l) => l.label.length * font * 0.58);
  const total = widths.reduce((a, b) => a + b, 0) + gap * (L.layers.length - 1);
  const anchors = L.layers.map((l) => px(l.anchor));
  const mid = (anchors[0][0] + anchors[anchors.length - 1][0]) / 2;
  let lx = Math.min(Math.max(mid - total / 2, 4), Math.max(w - total - 4, 4));
  const ly = ay + 28;
  L.layers.forEach((l, i) => {
    const cx = lx + widths[i] / 2;
    svg.append(node('line', { x1: anchors[i][0], y1: anchors[i][1] + 3, x2: cx, y2: ly - font, stroke: '#6d655b', 'stroke-width': 0.8 }));
    svg.append(node('text', { ...HALO, x: cx, y: ly, 'text-anchor': 'middle', 'font-size': font, fill: '#2a2622', class: 'side-label' }, l.label));
    lx += widths[i] + gap;
  });

  // Which way is which, beside the moulding.
  const [fx, fy] = px([0, L.faceWidth * 0.35]), [kx] = px([L.depth, 0]);
  svg.append(node('text', { ...HALO, x: fx - 6, y: fy, 'text-anchor': 'end', 'font-size': 10, fill: '#6d655b' }, 'Front'));
  svg.append(node('text', { ...HALO, x: kx + 6, y: fy, 'text-anchor': 'start', 'font-size': 10, fill: '#6d655b' }, 'Back (wall)'));
  svg.append(node('text', { ...HALO, x: 8, y: 14, 'font-size': 10, fill: '#6d655b', class: 'side-caption' },
    `Stack ${formatInches(L.stack)} in a ${formatInches(L.rabbetDepth)} rabbet`));
}
