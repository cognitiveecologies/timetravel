import { windowOf } from './timing.ts';
import type { Item, Timing } from './types.ts';

export const normTitle = (title: string): string =>
  title.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

/** Stable identity for "the same thing": normalised title plus start date. */
export const fingerprint = (title: string, timing: Timing | null): string => `${normTitle(title)}|${timing?.start ?? ''}`;

function similarTitles(a: string, b: string): boolean {
  const x = normTitle(a);
  const y = normTitle(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const sa = new Set(x.split(' '));
  const sb = new Set(y.split(' '));
  const shared = [...sa].filter((w) => sb.has(w)).length;
  return shared / new Set([...sa, ...sb]).size >= 0.8;
}

/** An existing item that looks like the same thing: a near-identical title with an overlapping window. */
export function findDuplicate(title: string, timing: Timing | null, items: Item[]): Item | null {
  const w = timing ? windowOf(timing) : null;
  for (const item of items) {
    if (item.status === 'dropped' || !similarTitles(title, item.title)) continue;
    const iw = windowOf(item.timing);
    if (!w || !iw) {
      if (!w && !iw) return item;
      continue;
    }
    if (w[0] <= iw[1] && iw[0] <= w[1]) return item;
  }
  return null;
}
