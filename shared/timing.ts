import {
  dayNumber, daysInMonth, fromYmd, isoOf, MONTH_NAMES, shortDate, ymd, weekdayOf,
} from './dates.ts';
import type { Item, ItemFields, Precision, Side, Timing } from './types.ts';

export type Modifier = 'early' | 'mid' | 'late' | null;
export type Season = 'winter' | 'spring' | 'summer' | 'fall';

/**
 * Northern-hemisphere seasons. Winter is labelled by the year it ends in, so
 * "winter 2027" is Dec 2026 – Feb 2027 — the winter people mean when they say it
 * in late 2026.
 */
export function seasonWindow(season: Season, year: number): [number, number] {
  switch (season) {
    case 'winter': return [fromYmd(year - 1, 12, 1), fromYmd(year, 2, daysInMonth(year, 2))];
    case 'spring': return [fromYmd(year, 3, 1), fromYmd(year, 5, 31)];
    case 'summer': return [fromYmd(year, 6, 1), fromYmd(year, 8, 31)];
    case 'fall': return [fromYmd(year, 9, 1), fromYmd(year, 11, 30)];
  }
}

/** Narrows a window to its first, middle or last third. */
export function applyModifier(start: number, end: number, modifier: Modifier): [number, number] {
  if (!modifier) return [start, end];
  const span = end - start + 1;
  const a = start + Math.round(span / 3);
  const b = start + Math.round((2 * span) / 3);
  if (modifier === 'early') return [start, a - 1];
  if (modifier === 'mid') return [a, b - 1];
  return [b, end];
}

const make = (precision: Precision, start: number, end: number, label: string, time: string | null = null): Timing => ({
  precision, start: isoOf(start), end: isoOf(end), label, time,
});

export const dayTiming = (n: number, label: string, time: string | null = null): Timing =>
  make(time ? 'time' : 'day', n, n, label, time);

export const weekTiming = (mondayN: number, label: string): Timing => make('week', mondayN, mondayN + 6, label);

export const monthTiming = (y: number, m: number, label: string, modifier: Modifier = null): Timing => {
  const [s, e] = applyModifier(fromYmd(y, m, 1), fromYmd(y, m, daysInMonth(y, m)), modifier);
  return make('month', s, e, label);
};

export const seasonTiming = (season: Season, y: number, label: string, modifier: Modifier = null): Timing => {
  const [s0, e0] = seasonWindow(season, y);
  const [s, e] = applyModifier(s0, e0, modifier);
  return make('season', s, e, label);
};

export const quarterTiming = (y: number, q: number, label: string): Timing =>
  make('quarter', fromYmd(y, (q - 1) * 3 + 1, 1), fromYmd(y, q * 3, daysInMonth(y, q * 3)), label);

export const halfTiming = (y: number, h: number, label: string): Timing =>
  make('half', fromYmd(y, h === 1 ? 1 : 7, 1), fromYmd(y, h === 1 ? 6 : 12, h === 1 ? 30 : 31), label);

export const yearTiming = (y: number, label: string, modifier: Modifier = null): Timing => {
  const [s, e] = applyModifier(fromYmd(y, 1, 1), fromYmd(y, 12, 31), modifier);
  return make('year', s, e, label);
};

export const rangeTiming = (s: number, e: number, label: string): Timing =>
  make('range', Math.min(s, e), Math.max(s, e), label);

export const somedayTiming = (label = 'Someday'): Timing => ({
  precision: 'someday', start: null, end: null, label, time: null,
});

/** The window as day numbers, or null for "someday". */
export function windowOf(t: Timing): [number, number] | null {
  if (!t.start || !t.end || t.precision === 'someday') return null;
  return [dayNumber(t.start), dayNumber(t.end)];
}

/** Tied to one calendar day — these attach directly to the spine. */
export const isExact = (t: Timing): boolean => t.precision === 'day' || t.precision === 'time';

/** Milestones rather than tasks; only a guess, and anything with deadline words in it stays a deadline. */
const LIFE_WORDS = /\b(wedding|birthday|anniversary|graduation|funeral|retirement|engagement|moving to|move to)\b/i;
const HARD_WORDS = /\b(due|deadline|closes?|submit|submission|apply by|application)\b/i;

/**
 * Exact dates are deadlines and vaguer windows are plans — unless the words say
 * otherwise. A "from … to …" range is something being worked on over that span,
 * unless it reads like a deadline or an application window.
 */
export function guessSide(text: string, timing: Timing): Side {
  if (timing.precision !== 'range' && timing.precision !== 'someday' && LIFE_WORDS.test(text) && !HARD_WORDS.test(text)) return 'life';
  if (timing.precision === 'range') {
    if (/\b(due|deadline|closes?|submit by)\b/i.test(text)) return 'deadline';
    if (/\b(applications?|submissions?|open call|apply)\b/i.test(text)) return 'plan';
    return 'duration';
  }
  if (!isExact(timing)) return /\b(due|deadline|closes?|submit by|must)\b/i.test(text) && timing.precision !== 'someday' && timing.precision !== 'year' ? 'deadline' : 'plan';
  const planWords = /\b(work on|draft|write|prep|prepare|start|plan to|aim to|finish|revise|research|outline)\b/i;
  return planWords.test(text) && !HARD_WORDS.test(text) ? 'plan' : 'deadline';
}

const fmtTime = (hhmm: string): string => {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'pm' : 'am';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${hour}${suffix}` : `${hour}:${String(m).padStart(2, '0')}${suffix}`;
};

/** A short label for cards and chips. */
export function whenLabel(t: Timing): string {
  const w = windowOf(t);
  if (!w) return t.label || 'Someday';
  const [s, e] = w;
  if (isExact(t)) return t.time ? `${shortDate(s)} · ${fmtTime(t.time)}` : shortDate(s);
  if (t.label) return t.label;
  const a = ymd(s);
  switch (t.precision) {
    case 'month': return `${MONTH_NAMES[a.m - 1]} ${a.y}`;
    case 'year': return String(a.y);
    default: return `${shortDate(s)} – ${shortDate(e, true)}`;
  }
}

/** "Sep 1 – Dec 31, 2026": how a duration reads on cards and the reminder note. */
export function durationLabel(t: Timing): string {
  const w = windowOf(t);
  if (!w) return t.label || 'No dates';
  const [s, e] = w;
  if (s === e) return shortDate(s, true);
  return `${shortDate(s, ymd(s).y !== ymd(e).y)} – ${shortDate(e, true)}`;
}

/** What to show as an item's "when": durations spell out their span, everything else uses its own words. */
export const itemWhen = (item: Pick<Item, 'side' | 'timing'>): string =>
  item.side === 'duration' ? durationLabel(item.timing) : whenLabel(item.timing);

/** Rules the schema can't express. Returns a message to show the user, or null when fine. */
export function validateFields(fields: Pick<ItemFields, 'side' | 'timing'>): string | null {
  if (fields.side === 'duration' && !windowOf(fields.timing)) {
    return 'An ongoing item needs a start and an end date.';
  }
  return null;
}

/** The resolved window, spelled out — shown next to whatever the user typed. */
export function describeWindow(t: Timing): string {
  const w = windowOf(t);
  if (!w) return 'no date';
  const [s, e] = w;
  if (s === e) return `${shortDate(s, true)}${t.time ? ` · ${fmtTime(t.time)}` : ''} (${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][weekdayOf(s)]})`;
  return `${shortDate(s, true)} – ${shortDate(e, true)}`;
}

/** Where an item lands on the spine: deadlines by when the window closes, plans by when it opens. */
export function anchorDay(side: Side, t: Timing): number | null {
  const w = windowOf(t);
  if (!w) return null;
  return side === 'deadline' ? w[1] : w[0];
}
