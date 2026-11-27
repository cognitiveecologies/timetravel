import { useEffect, useState } from 'react';

/**
 * Mid-tone earth colours: moss, clay, ochre, lake, heather, bark, sage, slate.
 * Each reads on both the light and the dark ground, and is only ever used as a tint or an edge.
 */
const CATEGORY_COLORS = ['#66803f', '#a8593a', '#b58a2c', '#4d7480', '#7c5b78', '#7a5c3e', '#7d9273', '#5f6f8a'] as const;
const NO_CATEGORY = '#8a8577';

/** A stable colour per category, so the same tag is always the same colour. */
export function categoryColor(category: string): string {
  if (!category.trim()) return NO_CATEGORY;
  let h = 0;
  for (const ch of category.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return CATEGORY_COLORS[h % CATEGORY_COLORS.length];
}

/** A band pinned to a column gets that column's fixed colour, picking which track it reads as at a glance. */
export function columnColor(column: number): string {
  return CATEGORY_COLORS[(column - 1) % CATEGORY_COLORS.length];
}

/** localStorage-backed state for small per-viewer preferences. Always renders fine without storage. */
export function usePref<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(`tt:${key}`);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(`tt:${key}`, JSON.stringify(value));
    } catch {
      /* storage unavailable — the preference just won't persist */
    }
  }, [key, value]);
  return [value, setValue];
}

export const PRIORITY_LABEL = { 1: 'P1', 2: 'P2', 3: 'P3' } as const;

export function flashItem(id: string): void {
  const el = document.getElementById(`item-${id}`);
  if (!el) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  el.classList.remove('flash');
  void el.offsetWidth; // restart the animation
  el.classList.add('flash');
}
