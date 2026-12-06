import { describe, it, expect } from 'vitest';
import { renderShopSheet, boardDiagramSvg } from '../src/ui/shopSheet';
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
    for (const s of ['101 1/32"', '15/32"', '1 1/8"', '9/32"', '21 3/8"', '25 3/8"', 'Enough lumber', 'v0.1.0']) {
      expect(text).toContain(s);
    }
    for (const h of ['1 Rough stock', '2 Milled stick', '3 Rabbet (table saw)', '4 Miters', '5 Package', '6 Summary']) {
      expect(text).toContain(h);
    }
  });

  it('says so when lumber is short', () => {
    const { project, frame, dims, cut, lumber } = setup(false);
    const text = renderShopSheet(project, frame, dims, cut, lumber).textContent ?? '';
    expect(text).toContain('Not enough lumber');
  });

  it('draws four labeled pieces per stick set', () => {
    const { project, cut, lumber } = setup();
    const svg = boardDiagramSvg(project.boards[0], 0, lumber, project.allowances, cut);
    expect(svg.match(/data-piece=/g)).toHaveLength(4);
    expect(boardDiagramSvg(project.boards[0], 0, lumber, project.allowances).match(/data-piece=/g)).toHaveLength(4);
  });
});
