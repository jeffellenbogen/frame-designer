import { describe, it, expect } from 'vitest';
import { explodeStep } from '../src/scene/closeup';
import type { FrameDims } from '../src/model/types';

const dimsOf = (width: number, height: number) => ({ outer: { width, height } }) as FrameDims;

describe('explodeStep', () => {
  it('spreads a 24x28 frame over 0.45 of its larger side across layers plus the moulding', () => {
    expect(explodeStep(dimsOf(24, 28), 4)).toBeCloseTo(2.52, 5);
    expect(explodeStep(dimsOf(24, 28), 2)).toBeCloseTo(4.2, 5);
  });
  it('never goes below 1 inch, even on a small frame', () => {
    expect(explodeStep(dimsOf(8, 10), 4)).toBe(1);
    expect(explodeStep(dimsOf(8, 10), 2)).toBeCloseTo(1.5, 5);
  });
  it('guards a zero layer count', () => {
    expect(explodeStep(dimsOf(24, 28), 0)).toBeCloseTo(6.3, 5);
  });
});
