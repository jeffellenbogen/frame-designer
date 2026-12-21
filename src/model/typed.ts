import type { TypedPlaces } from './types';

/** A typed-places map read from a file: keeps entries of 1–4 whole places; undefined when none are left. */
export function cleanTyped(v: unknown): TypedPlaces | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined;
  const out: TypedPlaces = {};
  for (const [k, n] of Object.entries(v)) {
    if (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 4) out[k] = n;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** `o` with `typed` replaced by its cleaned form, or without it. */
export function withCleanTyped<T extends { typed?: TypedPlaces }>(o: T): T {
  const { typed, ...rest } = o;
  const clean = cleanTyped(typed);
  return (clean ? { ...rest, typed: clean } : rest) as T;
}

/** Where an inch field keeps how its value was typed: decimal places, or null for fractions. */
export interface TypedSlot { get(): number | null; set(places: number | null): void }

/** owner.typed[key] as a TypedSlot; the entry is removed when the value goes back to fractions. */
export function typedSlot(owner: { typed?: Record<string, number> }, key: string): TypedSlot {
  return {
    get: () => owner.typed?.[key] ?? null,
    set: (places) => {
      if (places === null) {
        if (owner.typed) delete owner.typed[key];
        if (owner.typed && Object.keys(owner.typed).length === 0) delete owner.typed;
      } else {
        owner.typed = { ...owner.typed, [key]: places };
      }
    },
  };
}
