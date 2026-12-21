const EPS = 1e-9;

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** Format inches as a whole + fraction reduced, rounded to the nearest 1/32". Negatives read "-1 1/2"". */
export function formatInches(x: number, opts: { decimal?: boolean } = {}): string {
  const n = Math.round(Math.abs(x) * 32);
  const sign = x < 0 && n > 0 ? '-' : '';
  const whole = Math.floor(n / 32);
  const rem = n - whole * 32;
  let text: string;
  if (rem === 0) {
    text = `${whole}"`;
  } else {
    const g = gcd(rem, 32);
    const frac = `${rem / g}/${32 / g}`;
    text = whole === 0 ? `${frac}"` : `${whole} ${frac}"`;
  }
  text = sign + text;
  return opts.decimal ? `${text} (${x.toFixed(3)})` : text;
}

export function formatSize(
  s: { width: number; height: number },
  opts: { decimal?: boolean } = {},
): string {
  return `${formatInches(s.width, opts)} × ${formatInches(s.height, opts)}`;
}

/** Parse "23 3/4", "23-3/4\"", "3/4", "1.5". Returns null for invalid or negative input. */
export function parseInches(text: string): number | null {
  const t = text.replace(/["”″]/g, '').trim();
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d*\.?\d+)$/))) return Number(m[1]);
  if ((m = t.match(/^(\d+)\/(\d+)$/))) {
    const d = Number(m[2]);
    return d === 0 ? null : Number(m[1]) / d;
  }
  if ((m = t.match(/^(\d+)[\s-]+(\d+)\/(\d+)$/))) {
    const d = Number(m[3]);
    return d === 0 ? null : Number(m[1]) + Number(m[2]) / d;
  }
  return null;
}

/** Round up to the next 1/32"; exact 32nds stay put. */
export function ceil32(x: number): number {
  return Math.ceil(x * 32 - EPS) / 32;
}

/** Decimal places typed in a plain decimal ("28.67" → 2, "0.500" → 3, at most 4); null for whole numbers and fractions. */
export function typedDecimals(text: string): number | null {
  const m = text.replace(/["”″]/g, '').trim().match(/^\d*\.(\d+)$/);
  return m ? Math.min(m[1].length, 4) : null;
}

/** Inches as a decimal with exactly `places` places: formatDecimal(0.5, 3) → '0.500"'. */
export function formatDecimal(x: number, places: number): string {
  return `${x.toFixed(places)}"`;
}

/**
 * A value in the style it was typed: `places` decimals when they show it exactly, otherwise at least
 * thousandths, so a value the app worked out (18.953) never reads as a rounder one (19.0).
 */
export function formatTyped(x: number, places: number): string {
  const exact = Math.abs(Number(x.toFixed(places)) - x) < EPS;
  return formatDecimal(x, exact ? places : Math.max(places, 3));
}
