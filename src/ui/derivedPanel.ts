import { formatInches, formatSize } from '../units';
import type { FrameDims, FrameSpec, Size } from '../model/types';
import { el } from './fields';

function row(label: string, main: string, sub: string, note = ''): HTMLElement {
  const r = el('div', 'dv-row');
  const name = el('dt', 'dv-label', label);
  if (note) name.append(el('span', 'dv-note', note));
  const val = el('dd', 'dv-value');
  val.append(el('span', 'dv-main', main), el('span', 'dv-sub', sub));
  r.append(name, val);
  return r;
}

const size = (label: string, s: Size, note = '') =>
  row(label, formatSize(s), `${s.width.toFixed(3)} × ${s.height.toFixed(3)}`, note);
const len = (label: string, v: number, note = '') => row(label, formatInches(v), v.toFixed(3), note);

/** Live derived values for the selected frame; every number comes from computeFrame. */
export function renderDerived(container: HTMLElement, frame: FrameSpec | null, dims: FrameDims | null): void {
  container.replaceChildren();
  if (!frame || !dims) {
    container.append(el('p', 'empty', 'Select a frame to see its dimensions.'));
    return;
  }
  const list = el('dl', 'dv');
  list.append(
    size('Outer size', dims.outer),
    ...(dims.matWindow && frame.mat.enabled ? [size('Mat window', dims.matWindow, 'front face of the mat')] : []),
    size('Sight opening', dims.sight),
    size('Rabbet opening', dims.rabbetOpening),
    size('Package', dims.package, 'glass · mat · backing'),
    len('Stack', dims.stack),
    len('Rabbet depth', dims.rabbetDepth, frame.moulding.rabbetDepth === null ? 'auto' : 'manual'),
    len('Front lip', dims.frontLip),
  );
  container.append(list);
}

export function renderWarnings(container: HTMLElement, dims: FrameDims | null): void {
  container.replaceChildren();
  if (!dims) return;
  if (dims.warnings.length === 0) {
    container.append(el('p', 'warn-ok', 'No problems found.'));
    return;
  }
  const list = el('ul', 'warn-list');
  const sorted = [...dims.warnings].sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
  for (const w of sorted) {
    const item = el('li', `warn-item warn-${w.level}`);
    item.append(el('span', 'warn-tag', w.level === 'error' ? 'Error' : 'Warning'), el('span', 'warn-msg', w.message));
    list.append(item);
  }
  container.append(list);
}
