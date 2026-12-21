import type { Board, Nominal, OrientationPref, Project, ShopAllowances } from '../model/types';
import { NOMINAL_THICKNESS } from '../model/defaults';
import { button, el, inchField, numberField, section, selectField, setFieldValue, textField, typedSlot } from './fields';

const NOMINALS: { label: string; value: Nominal }[] = [
  { label: '4/4', value: '4/4' },
  { label: '5/4', value: '5/4' },
  { label: '6/4', value: '6/4' },
  { label: '8/4', value: '8/4' },
  { label: 'Custom', value: 'custom' },
];

const ALLOWANCES: [keyof ShopAllowances, string][] = [
  ['thickness', 'Thickness allowance'],
  ['widthPerStrip', 'Width allowance per strip'],
  ['ripKerf', 'Rip kerf'],
  ['length', 'Length allowance'],
  ['sawKerf', 'Saw kerf'],
  ['endTrim', 'End trim per end'],
];

function newBoard(n: number): Board {
  return { id: crypto.randomUUID(), label: `Board ${n}`, nominal: '4/4', roughThickness: NOMINAL_THICKNESS['4/4'], width: 6, length: 96, count: 1 };
}

function boardCard(b: Board, onChange: () => void, onRemove: () => void): HTMLElement {
  const card = el('div', 'board-card');
  const thickness = inchField('Rough thickness', b.roughThickness, n => {
    b.roughThickness = n;
    const nominal = b.nominal === 'custom' ? undefined : NOMINAL_THICKNESS[b.nominal];
    if (nominal !== undefined && Math.abs(nominal - n) > 1e-9) {
      b.nominal = 'custom';
      (nominalField.querySelector('select') as HTMLSelectElement).value = 'custom';
    }
    onChange();
  }, { typed: typedSlot(b, 'roughThickness') });
  const nominalField = selectField('Nominal', NOMINALS, b.nominal, v => {
    b.nominal = v;
    if (v !== 'custom') {
      b.roughThickness = NOMINAL_THICKNESS[v];
      typedSlot(b, 'roughThickness').set(null); // a nominal size isn't a typed measurement
      setFieldValue(thickness, b.roughThickness);
    }
    onChange();
  });
  const head = el('div', 'board-head');
  head.append(
    textField('Label', b.label, s => { b.label = s; onChange(); }),
    button('Remove', onRemove, 'btn btn-quiet btn-danger'),
  );
  const row1 = el('div', 'field-row');
  row1.append(nominalField, thickness);
  const row2 = el('div', 'field-row field-row-3');
  row2.append(
    inchField('Width', b.width, n => { b.width = n; onChange(); }, { typed: typedSlot(b, 'width') }),
    inchField('Length', b.length, n => { b.length = n; onChange(); }, { typed: typedSlot(b, 'length') }),
    numberField('Count', b.count, n => { b.count = n; onChange(); }, { min: 1, integer: true }),
  );
  card.append(head, row1, row2);
  return card;
}

/** Boards on hand, shop allowances, orientation and stick count. Edits mutate `project` and call onChange. */
export function renderLumberForm(project: Project, onChange: () => void): HTMLElement {
  const root = el('div', 'lumber-form');
  const boards = el('div', 'boards');

  const drawBoards = () => {
    boards.replaceChildren();
    if (project.boards.length === 0) boards.append(el('p', 'empty', 'No boards yet. Add the stock you plan to use.'));
    for (const b of project.boards) {
      boards.append(boardCard(b, onChange, () => {
        project.boards = project.boards.filter(x => x.id !== b.id);
        drawBoards();
        onChange();
      }));
    }
  };
  drawBoards();
  const add = button('Add board', () => {
    project.boards.push(newBoard(project.boards.length + 1));
    drawBoards();
    onChange();
  }, 'btn btn-add');

  const allowances = el('div', 'field-grid');
  for (const [key, label] of ALLOWANCES) {
    allowances.append(inchField(label, project.allowances[key], n => { project.allowances[key] = n; onChange(); }, { typed: typedSlot(project, `allowances.${key}`) }));
  }

  const options = el('div', 'field-row');
  options.append(
    selectField<OrientationPref>('Orientation', [
      { label: 'Auto', value: 'auto' },
      { label: 'Face (flat)', value: 'face' },
      { label: 'Edge', value: 'edge' },
    ], project.orientation, v => { project.orientation = v; onChange(); }),
    selectField('Sticks', [
      { label: '1 stick', value: '1' },
      { label: '2 sticks', value: '2' },
    ], String(project.sticks), v => { project.sticks = v === '2' ? 2 : 1; onChange(); }),
  );

  root.append(section('Boards', boards, add), section('Allowances', allowances), section('Milling', options));
  return root;
}
