import { describe, it, expect, vi } from 'vitest';
import { inchField, setFieldValue } from '../src/ui/fields';

function type(field: HTMLElement, text: string): void {
  const input = field.querySelector('input') as HTMLInputElement;
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('inchField', () => {
  it('displays the value with formatInches', () => {
    const f = inchField('Face width', 1.5, () => {});
    expect((f.querySelector('input') as HTMLInputElement).value).toBe('1 1/2"');
    expect(f.textContent).toContain('Face width');
  });

  it('calls onValid with the parsed number for valid input', () => {
    const onValid = vi.fn();
    const f = inchField('Face width', 1.5, onValid);
    type(f, '1 3/4');
    expect(onValid).toHaveBeenCalledWith(1.75);
    expect(f.classList.contains('invalid')).toBe(false);
  });

  it('marks invalid input and does not call onValid', () => {
    const onValid = vi.fn();
    const f = inchField('Face width', 1.5, onValid);
    type(f, 'abc');
    expect(f.classList.contains('invalid')).toBe(true);
    expect(onValid).not.toHaveBeenCalled();
  });

  it('clears the invalid mark once the input is valid again', () => {
    const onValid = vi.fn();
    const f = inchField('Face width', 1.5, onValid);
    type(f, '');
    expect(f.classList.contains('invalid')).toBe(true);
    type(f, '23-3/4"');
    expect(f.classList.contains('invalid')).toBe(false);
    expect(onValid).toHaveBeenCalledTimes(1);
    expect(onValid).toHaveBeenCalledWith(23.75);
  });
});

describe('inchField positive', () => {
  it('rejects zero when positive is required', () => {
    const onValid = vi.fn();
    const f = inchField('Width', 16, onValid, { positive: true });
    type(f, '0');
    expect(f.classList.contains('invalid')).toBe(true);
    expect(onValid).not.toHaveBeenCalled();
  });

  it('still accepts zero when positive is not required', () => {
    const onValid = vi.fn();
    const f = inchField('Overlap', 0.125, onValid);
    type(f, '0');
    expect(f.classList.contains('invalid')).toBe(false);
    expect(onValid).toHaveBeenCalledWith(0);
  });
});

describe('openOverlay', () => {
  it('makes the rest of the page inert until it closes, and restores it', async () => {
    const { openOverlay } = await import('../src/ui/fields');
    const app = document.createElement('div');
    document.body.append(app);
    const a = document.createElement('div');
    const closeA = openOverlay(a);
    expect(a.isConnected).toBe(true);
    expect(app.inert).toBe(true);
    expect(a.inert).toBeFalsy();
    const b = document.createElement('div'); // a second overlay on top (e.g. a confirm over the editor)
    const closeB = openOverlay(b);
    closeB();
    expect(app.inert).toBe(true); // a is still open
    closeA();
    closeA(); // closing twice is harmless
    expect(a.isConnected).toBe(false);
    expect(app.inert).toBe(false);
    app.remove();
  });
});

describe('inchField decimals stay as typed', () => {
  const blur = (f: HTMLElement) => (f.querySelector('input') as HTMLInputElement).dispatchEvent(new Event('blur'));
  const shown = (f: HTMLElement) => (f.querySelector('input') as HTMLInputElement).value;
  const slot = (start: number | null = null) => {
    let d = start;
    return { get: () => d, set: vi.fn((x: number | null) => { d = x; }) };
  };

  it('a typed decimal stays a decimal after blur, with the same places, and no hint', () => {
    const s = slot();
    const f = inchField('Width', 16, () => {}, { typed: s });
    type(f, '28.67');
    blur(f);
    expect(shown(f)).toBe('28.67"');
    expect(s.set).toHaveBeenLastCalledWith(2);
    expect(f.querySelector('.field-hint')!.textContent).toBe('');
  });

  it('trailing zeros a caliper shows are kept', () => {
    const f = inchField('Thickness', 0.1, () => {}, { typed: slot() });
    type(f, '0.500');
    blur(f);
    expect(shown(f)).toBe('0.500"');
  });

  it('a typed fraction goes back to fractions', () => {
    const s = slot(2);
    const f = inchField('Width', 28.67, () => {}, { typed: s });
    expect(shown(f)).toBe('28.67"');
    type(f, '28 3/4');
    blur(f);
    expect(shown(f)).toBe('28 3/4"');
    expect(s.set).toHaveBeenLastCalledWith(null);
  });

  it('a value set from elsewhere uses the remembered style', () => {
    const f = inchField('Height', 20, () => {}, { typed: slot(3) });
    setFieldValue(f, 21.4285714);
    expect(shown(f)).toBe('21.429"');
  });

  it('without a slot, a decimal still keeps its places until the field is rebuilt', () => {
    const f = inchField('Width', 16, () => {});
    type(f, '1.25');
    blur(f);
    expect(shown(f)).toBe('1.25"');
  });

  it('invalid text does not change the remembered style', () => {
    const s = slot(2);
    const f = inchField('Width', 28.67, () => {}, { typed: s });
    type(f, '28.6x');
    expect(s.set).not.toHaveBeenCalled();
  });
});

describe('a value worked out by the app is not over-rounded', () => {
  const show = (places: number, v: number) => {
    const f = inchField('Height', 1, () => {}, { typed: { get: () => places, set: () => {} } });
    setFieldValue(f, v);
    return (f.querySelector('input') as HTMLInputElement).value;
  };
  it('shows thousandths when the typed places would hide part of the value', () => {
    expect(show(1, 18.9532486)).toBe('18.953"');
    expect(show(1, 0.46875)).toBe('0.469"');
    expect(show(2, 19.0663)).toBe('19.066"');
  });
  it('keeps the typed places when they show the value exactly', () => {
    expect(show(1, 19)).toBe('19.0"');
    expect(show(3, 0.5)).toBe('0.500"');
    expect(show(2, 28.67)).toBe('28.67"');
  });
});
