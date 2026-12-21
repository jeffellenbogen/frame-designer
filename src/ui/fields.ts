import { formatDecimal, formatInches, parseInches, typedDecimals } from '../units';
import type { Preset } from '../model/defaults';

/** Create an element with an optional class and text. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

export function button(text: string, onClick: () => void, cls = 'btn'): HTMLButtonElement {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function shell(label: string): { root: HTMLLabelElement; head: HTMLSpanElement; control: HTMLSpanElement } {
  const root = el('label', 'field');
  const head = el('span', 'field-head');
  head.append(el('span', 'field-label', label));
  const control = el('span', 'field-control');
  root.append(head, control);
  return { root, head, control };
}

export { typedSlot, type TypedSlot } from '../model/typed';
import type { TypedSlot } from '../model/typed';

const setters = new WeakMap<HTMLElement, (v: number) => void>();

/** Update an inch field's shown value from outside (skipped while the user is typing in it). */
export function setFieldValue(field: HTMLElement, v: number): void {
  setters.get(field)?.(v);
}

export function setFieldDisabled(field: HTMLElement, disabled: boolean): void {
  field.classList.toggle('disabled', disabled);
  field.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select').forEach(i => { i.disabled = disabled; });
}

const isExact32 = (v: number) => Math.abs(v * 32 - Math.round(v * 32)) < 1e-6;

/**
 * Inch input. Accepts fractions ("23 3/4", "23-3/4\"", "3/4", "1.5").
 * Invalid text marks the field `invalid` and never calls onValid, so the model keeps its last good value.
 * `commit: 'change'` waits for Enter or blur before calling onValid (for values that move other things).
 * `positive: true` treats 0 as invalid (sizes that must be greater than zero).
 */
export function inchField(
  label: string,
  value: number,
  onValid: (n: number) => void,
  opts: { commit?: 'input' | 'change'; positive?: boolean; typed?: TypedSlot } = {},
): HTMLElement {
  const { root, head, control } = shell(label);
  root.classList.add('field-inch');
  const input = el('input', 'inch-input');
  input.type = 'text';
  input.inputMode = 'decimal';
  input.spellcheck = false;
  input.autocomplete = 'off';
  const hint = el('span', 'field-hint');
  control.append(input);
  head.append(hint);

  let good = value;
  // Decimal places the value was typed with (kept in the project when a slot is given); null shows fractions.
  let places: number | null = opts.typed?.get() ?? null;
  const show = (v: number) => {
    places = opts.typed ? opts.typed.get() : places;
    if (places !== null) {
      input.value = formatDecimal(v, places);
      hint.textContent = '';
      return;
    }
    input.value = formatInches(v);
    // 32nds can't show thin stock like 0.055", so give the exact decimal beside it.
    hint.textContent = isExact32(v) ? '' : `${v.toFixed(3)}"`;
  };
  /** Remember how a valid entry was typed: a decimal keeps its places, a fraction or whole number shows fractions. */
  const remember = () => {
    places = typedDecimals(input.value);
    opts.typed?.set(places);
  };
  const markInvalid = (bad: boolean) => {
    root.classList.toggle('invalid', bad);
    if (bad) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  };
  show(value);
  const parse = (): number | null => {
    const n = parseInches(input.value);
    return n === null || (opts.positive && n <= 0) ? null : n;
  };

  input.addEventListener('input', () => {
    const n = parse();
    markInvalid(n === null);
    if (n === null || opts.commit === 'change') return;
    good = n;
    remember();
    onValid(n);
  });
  input.addEventListener('change', () => {
    const n = parse();
    if (n === null || opts.commit !== 'change') return;
    good = n;
    remember();
    onValid(n);
  });
  input.addEventListener('blur', () => {
    if (!root.classList.contains('invalid')) show(good);
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') { markInvalid(false); show(good); input.blur(); }
  });
  setters.set(root, v => {
    good = v;
    if (document.activeElement !== input) { markInvalid(false); show(v); }
  });
  return root;
}

export function numberField(
  label: string,
  value: number,
  onValid: (n: number) => void,
  opts: { min?: number; integer?: boolean } = {},
): HTMLElement {
  const { root, control } = shell(label);
  const input = el('input', 'num-input');
  input.type = 'text';
  input.inputMode = 'numeric';
  input.value = String(value);
  control.append(input);
  input.addEventListener('input', () => {
    const t = input.value.trim();
    const n = Number(t);
    const ok = t !== '' && Number.isFinite(n) && (opts.min === undefined || n >= opts.min) && (!opts.integer || Number.isInteger(n));
    root.classList.toggle('invalid', !ok);
    if (ok) onValid(n);
  });
  return root;
}

export function textField(label: string, value: string, onInput: (s: string) => void): HTMLElement {
  const { root, control } = shell(label);
  const input = el('input', 'text-input');
  input.type = 'text';
  input.value = value;
  control.append(input);
  input.addEventListener('input', () => onInput(input.value));
  return root;
}

export function selectField<T extends string>(
  label: string,
  options: { label: string; value: T }[],
  value: T,
  onChange: (v: T) => void,
): HTMLElement {
  const { root, control } = shell(label);
  const select = el('select', 'select-input');
  for (const o of options) {
    const opt = el('option', '', o.label);
    opt.value = o.value;
    select.append(opt);
  }
  select.value = value;
  control.append(select);
  select.addEventListener('change', () => onChange(select.value as T));
  return root;
}

export function checkField(label: string, checked: boolean, onChange: (v: boolean) => void): HTMLElement {
  const root = el('label', 'check');
  const input = el('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  root.append(input, el('span', '', label));
  return root;
}

/** Thickness picker: presets plus "Custom", which reveals an inch field. */
export function presetInchField(
  label: string,
  presets: Preset<number>[],
  value: number,
  onValid: (n: number) => void,
  typed?: TypedSlot,
): HTMLElement {
  const wrap = el('div', 'preset-field');
  const match = presets.find(p => Math.abs(p.value - value) < 1e-6);
  const custom = inchField('Custom thickness', value, onValid, { typed });
  custom.hidden = !!match;
  const options = [...presets.map((p, i) => ({ label: p.label, value: String(i) })), { label: 'Custom…', value: 'custom' }];
  const select = selectField(label, options, match ? String(presets.indexOf(match)) : 'custom', v => {
    custom.hidden = v !== 'custom';
    if (v !== 'custom') {
      const n = presets[Number(v)].value;
      typed?.set(null); // a preset isn't a typed measurement
      setFieldValue(custom, n);
      onValid(n);
    }
  });
  wrap.append(select, custom);
  return wrap;
}

/** Color swatches from presets, plus a free color picker. */
export function swatchField(
  label: string,
  presets: Preset<string>[],
  value: string,
  onChange: (v: string) => void,
): HTMLElement {
  const root = el('div', 'field field-swatch');
  const row = el('div', 'swatches');
  root.append(el('span', 'field-label', label), row);
  const picker = el('input', 'swatch-picker');
  picker.type = 'color';
  picker.title = 'Custom color';
  const mark = (v: string) => {
    let hit = false;
    row.querySelectorAll<HTMLButtonElement>('.swatch').forEach(b => {
      const on = b.dataset.value?.toLowerCase() === v.toLowerCase();
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
      hit ||= on;
    });
    picker.classList.toggle('active', !hit);
    picker.value = /^#[0-9a-f]{6}$/i.test(v) ? v : '#000000';
  };
  for (const p of presets) {
    const b = button('', () => { mark(p.value); onChange(p.value); }, 'swatch');
    b.dataset.value = p.value;
    b.title = p.label;
    b.setAttribute('aria-label', p.label);
    b.style.background = p.value;
    row.append(b);
  }
  picker.addEventListener('input', () => { mark(picker.value); onChange(picker.value); });
  row.append(picker);
  mark(value);
  return root;
}

const openState = new Map<string, boolean>();

/** Collapsible panel section; remembers open/closed across re-renders. */
export function section(title: string, ...children: Node[]): HTMLDetailsElement {
  const d = el('details', 'section');
  d.open = openState.get(title) ?? true;
  d.addEventListener('toggle', () => openState.set(title, d.open));
  const body = el('div', 'section-body');
  body.append(...children);
  d.append(el('summary', 'section-title', title), body);
  return d;
}

let held = 0;
/**
 * Opens a full-window overlay: appends it to the page and makes everything else inert (no focus,
 * clicks or keys reach the app behind it). Returns the close function, which removes it again.
 */
export function openOverlay(overlay: HTMLElement): () => void {
  const others = [...document.body.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c !== overlay);
  held++;
  others.forEach(c => { c.inert = true; });
  document.body.append(overlay);
  let open = true;
  return () => {
    if (!open) return;
    open = false;
    overlay.remove();
    held--;
    if (held === 0) document.querySelectorAll<HTMLElement>('body > *').forEach(c => { c.inert = false; });
  };
}
