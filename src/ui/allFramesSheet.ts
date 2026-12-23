import type { Project } from '../model/types';
import { computeFrame } from '../calc/frameGeometry';
import { computeCutList } from '../calc/cutList';
import { buyText, planProject, type FrameJob, type ProjectPlan } from '../calc/projectLumber';
import { APP_VERSION } from '../version';
import { el } from './fields';
import { allFrames, boardFigures, boardName, cap, f, leftoverTable, sec, stockTables, table } from './sheetParts';

export interface AllFrames { jobs: FrameJob[]; errors: { name: string; messages: string[] }[]; plan: ProjectPlan }

/** A, B, … Z, then 27, 28, … */
const tagOf = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : String(i + 1));

export function planAllFrames(project: Project): AllFrames {
  const errors: AllFrames['errors'] = [];
  const jobs = project.frames.map((frame, i): FrameJob => {
    const dims = computeFrame(frame);
    const name = frame.name || 'Untitled';
    const messages = dims.warnings.filter((w) => w.level === 'error').map((w) => w.message);
    if (messages.length) errors.push({ name, messages });
    return { id: frame.id, name, tag: tagOf(i), cut: computeCutList(frame, dims, project.allowances, project.sticks) };
  });
  return { jobs, errors, plan: planProject(jobs, project.boards, project.allowances, project.orientation, project.sticks) };
}

function list(items: string[], cls = ''): HTMLUListElement {
  const ul = el('ul', `sheet-list ${cls}`.trim());
  items.forEach((x) => ul.append(el('li', '', x)));
  return ul;
}

/** Every frame's lumber on one set of boards. Same regions as the one-frame sheet, so the view can swap between them. */
export function renderAllFramesSheet(project: Project, { jobs, errors, plan }: AllFrames): HTMLElement {
  const root = el('article', 'shop-sheet');
  const region = <T extends HTMLElement>(name: string, node: T): T => { node.dataset.region = name; return node; };
  const job = (id: string) => jobs.find((j) => j.id === id)!;

  const head = region('head', el('header', 'sheet-head'));
  head.append(el('h1', '', `Lumber for ${allFrames(jobs.length)}`), el('p', 'sheet-sub', project.name));

  const design = region('design', el('div', 'sheet-design'));
  if (errors.length) {
    const block = el('div', 'sheet-errors');
    block.setAttribute('role', 'alert');
    block.append(el('p', 'sheet-errors-title', 'Do not cut: a design has errors'),
      list(errors.flatMap((e) => e.messages.map((m) => `${e.name}: ${m}`))));
    design.append(block);
  }

  const body = region('s1-body', el('div', 'sheet-s1-body'));
  body.append(el('p', `sheet-verdict ${plan.enough ? 'ok' : 'short'}`,
    plan.enough ? `Enough lumber for ${allFrames(jobs.length)}` : plan.gaveUp ? `No layout found for ${allFrames(jobs.length)}` : 'Not enough lumber for every frame'));
  if (plan.gaveUp) body.append(el('p', 'sheet-note', 'There were too many layouts to try them all, so a tighter one may exist.'));
  if (!project.boards.length) body.append(list(['Add the boards you plan to use.'], 'sheet-shortfall'));
  if (plan.leftOut.length) {
    body.append(list(plan.leftOut.map((l) => `No room found for ${job(l.id).name}. ${l.reasons.join(' ')}`), 'sheet-shortfall'));
    const buy = buyText(plan, project.boards);
    if (buy) body.append(el('p', 'sheet-note', buy));
    if (plan.sticks.length) body.append(el('p', 'sheet-note', 'The diagrams show only the frames that fit.'));
  }
  body.append(table(['Frame', 'Name', 'Moulding (width × depth)', 'Orientation'], jobs.map((j) => {
    const o = plan.sticks.some((s) => s.frameId === j.id) ? plan.orientations[j.id] : undefined;
    return [j.tag, j.name, `${f(j.cut.faceWidth)} × ${f(j.cut.depth)}`, o ? (o === 'face' ? 'Face (flat)' : 'Edge') : '—'];
  })));
  boardFigures(body, project.boards, plan);
  if (plan.sticks.length) {
    body.append(el('p', 'sheet-note', `Board feet: ${plan.boardFeet.toFixed(2)}`));
    leftoverTable(body, project.boards, plan.leftovers);
  }

  const rest = region('rest', el('div', 'sheet-rest'));
  if (plan.sticks.length) {
    const sticks = sec('2 Strips and sticks', table(
      ['Board', 'Strip', 'Rip width', 'Frame', 'Pieces', 'Rough length', 'Final length'],
      plan.sticks.map((s) => [
        boardName(project.boards.find((b) => b.id === s.boardId), s.boardCopy), String(s.strip + 1), f(s.stripWidth),
        s.tag, s.pieces.map(cap).join(', '), f(s.roughLength), f(s.finalLength),
      ])));
    sticks.classList.add('sheet-long');
    rest.append(sticks);
  }
  rest.append(el('p', 'sheet-note', "Use each frame's own sheet for its rabbet, miters, glass, mat and backing."));

  const foot = region('foot', el('footer', 'sheet-foot'));
  foot.append(el('span', '', `${project.name} · All frames · ${new Date().toLocaleDateString()} · Frame Designer v${APP_VERSION}`));

  const s1 = el('section', 'sheet-section sheet-long');
  s1.append(el('h2', '', '1 Rough stock'), stockTables(project), body);
  root.append(head, design, s1, rest, foot);
  return root;
}
