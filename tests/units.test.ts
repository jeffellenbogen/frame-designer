import { describe, it, expect } from 'vitest';
import { formatInches, formatSize, parseInches, ceil32 } from '../src/units';

describe('formatInches', () => {
  it('rounds to nearest 1/32 and reduces', () => {
    expect(formatInches(101.03033)).toBe('101 1/32"');
    expect(formatInches(0.46875)).toBe('15/32"');
    expect(formatInches(23.75)).toBe('23 3/4"');
    expect(formatInches(1.125)).toBe('1 1/8"');
    expect(formatInches(0.99)).toBe('1"');
    expect(formatInches(0)).toBe('0"');
  });
  it('appends decimal when asked', () => {
    expect(formatInches(23.75, { decimal: true })).toBe('23 3/4" (23.750)');
  });
});

describe('formatSize', () => {
  it('formats width x height', () => {
    expect(formatSize({ width: 21.375, height: 25.375 })).toBe('21 3/8" × 25 3/8"');
  });
});

describe('parseInches', () => {
  it('accepts fractions and decimals', () => {
    expect(parseInches('23 3/4')).toBe(23.75);
    expect(parseInches('23-3/4"')).toBe(23.75);
    expect(parseInches('3/4')).toBe(0.75);
    expect(parseInches(' 1.5 ')).toBe(1.5);
  });
  it('rejects garbage', () => {
    expect(parseInches('')).toBeNull();
    expect(parseInches('abc')).toBeNull();
    expect(parseInches('1/0')).toBeNull();
    expect(parseInches('-2')).toBeNull();
  });
});

describe('ceil32', () => {
  it('rounds up to 1/32 with epsilon', () => {
    expect(ceil32(0.4675)).toBe(0.46875);
    expect(ceil32(0.40625)).toBe(0.40625);
  });
});
