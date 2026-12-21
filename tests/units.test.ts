import { describe, it, expect } from 'vitest';
import { formatInches, formatSize, parseInches, ceil32, typedDecimals, formatDecimal } from '../src/units';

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

describe('formatInches with negative values', () => {
  it('formats the sign and the magnitude separately', () => {
    expect(formatInches(-0.05)).toBe('-1/16"');
    expect(formatInches(-0.125)).toBe('-1/8"');
    expect(formatInches(-1.5)).toBe('-1 1/2"');
    expect(formatInches(-0.05, { decimal: true })).toBe('-1/16" (-0.050)');
  });

  it('does not show a minus sign for values that round to zero', () => {
    expect(formatInches(-0.01)).toBe('0"');
  });
});

describe('typedDecimals and formatDecimal', () => {
  it('counts the decimal places typed, and null for whole numbers and fractions', () => {
    expect(typedDecimals('28.67')).toBe(2);
    expect(typedDecimals('0.500"')).toBe(3);
    expect(typedDecimals('.055')).toBe(3);
    expect(typedDecimals('28')).toBeNull();
    expect(typedDecimals('23 3/4')).toBeNull();
    expect(typedDecimals('abc')).toBeNull();
  });

  it('caps at four places', () => {
    expect(typedDecimals('0.03125')).toBe(4);
  });

  it('formats with exactly the places given', () => {
    expect(formatDecimal(28.67, 2)).toBe('28.67"');
    expect(formatDecimal(0.5, 3)).toBe('0.500"');
    expect(formatDecimal(0.055, 3)).toBe('0.055"');
  });
});
