import { describe, it, expect, vi } from 'vitest';
import { inchField } from '../src/ui/fields';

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
