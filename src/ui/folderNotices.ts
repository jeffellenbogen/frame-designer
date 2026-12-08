import type { SkippedProject } from '../folder/sync';

/** A project name in curly quotes; an empty name reads “Untitled”. */
export const q = (name: string) => `“${name || 'Untitled'}”`;

/** "A", "A and B", "A, B and C". */
function joined(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** The notice for projects one sync left alone because their files couldn't be read; null when there are none. */
export function skippedNotice(skipped: SkippedProject[]): string | null {
  if (skipped.length === 0) return null;
  const label = (s: SkippedProject) => (s.name != null ? q(s.name) : `folder ${q(s.dir ?? '')}`);
  const read = skipped.filter((s) => s.reason !== 'write').map(label);
  const written = skipped.filter((s) => s.reason === 'write').map(label);
  const lines: string[] = [];
  if (read.length) lines.push(`Couldn't sync ${joined(read)} — ${read.length === 1 ? 'its' : 'their'} files couldn't be read.`);
  if (written.length) lines.push(`Couldn't sync ${joined(written)} — ${written.length === 1 ? 'it' : 'they'} couldn't be saved to the folder.`);
  return `${lines.join(' ')} The rest are up to date.`;
}

/** The notice for projects one sync added from the folder; null when there are none. */
export function importedNotice(names: string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return `Added ${q(names[0])} from the folder.`;
  return `Added ${names.length} projects from the folder: ${names.map(q).join(', ')}.`;
}

/** A set of project ids kept in localStorage (best-effort). */
export function readIds(key: string): Set<string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function writeIds(key: string, ids: Set<string>): void {
  try {
    if (ids.size) localStorage.setItem(key, JSON.stringify([...ids]));
    else localStorage.removeItem(key);
  } catch { /* best-effort */ }
}
