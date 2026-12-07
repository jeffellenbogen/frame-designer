import { describe, it, expect } from 'vitest';
import { renderDerived } from '../src/ui/derivedPanel';
import { computeFrame } from '../src/calc/frameGeometry';
import { defaultFrame } from '../src/model/defaults';

describe('derived panel', () => {
  const labels = (c: HTMLElement) => [...c.querySelectorAll('.dv-label')].map((x) => x.firstChild?.textContent);

  it('shows the mat window when the mat is enabled', () => {
    const f = defaultFrame();
    const c = document.createElement('div');
    renderDerived(c, f, computeFrame(f));
    expect(labels(c)).toContain('Mat window');
    expect(c.textContent).toContain('15 3/4" × 19 3/4"');
  });

  it('omits the mat window without a mat', () => {
    const f = defaultFrame();
    f.mat.enabled = false;
    const c = document.createElement('div');
    renderDerived(c, f, computeFrame(f));
    expect(labels(c)).not.toContain('Mat window');
  });
});
