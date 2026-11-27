import { dayNumber, shortDate, type ISODate } from './dates.ts';
import { isExact, itemWhen, windowOf } from './timing.ts';
import type { Item, Settings } from './types.ts';

export type Tier = 'short' | 'medium' | 'long';

export interface ReminderEntry {
  item: Item;
  /** Days from today; negative when overdue. */
  daysAway: number;
  /** "Fri, Sep 25" for exact dates, "sometime in spring 2027" for vague ones. */
  when: string;
  fuzzy: boolean;
}

export interface Reminders {
  overdue: ReminderEntry[];
  short: ReminderEntry[];
  medium: ReminderEntry[];
  long: ReminderEntry[];
}

/** Windows longer than this (a whole year, a half) never nag — they are always "open". */
const MAX_NAGGING_WINDOW_DAYS = 92;

/**
 * Sorts upcoming items into the sticky note's three bands. The bands are
 * exclusive: an item shows once, in the nearest tier it fits — short is the
 * next `short` days, medium reaches `medium` days out, long reaches `long`.
 *
 * Exact dates count by their date. Vague items count only when their window is
 * a season or shorter: by when it opens, or, once it is open, by when it closes —
 * "sometime in spring 2027" starts nagging a month before spring, and "sometime
 * this month" gets urgent as the month runs out. A duration is announced when it
 * starts and again as it nears its end.
 */
export function buildReminders(items: Item[], today: ISODate, settings: Settings['reminders']): Reminders {
  const now = dayNumber(today);
  const out: Reminders = { overdue: [], short: [], medium: [], long: [] };

  for (const item of items) {
    if (item.status !== 'open') continue;
    const w = windowOf(item.timing);
    if (!w) continue;
    const [start, end] = w;
    const exact = isExact(item.timing);

    if (end < now) {
      out.overdue.push({ item, daysAway: end - now, when: exact ? shortDate(end, true) : `was ${itemWhen(item)}`, fuzzy: !exact });
      continue;
    }
    const ongoing = item.side === 'duration';
    // Long vague windows (a year, a half) are always "open" and never nag — but a duration is worth
    // hearing about when it begins and when it is about to end, however long it runs.
    if (!exact && !ongoing && end - start + 1 > MAX_NAGGING_WINDOW_DAYS) continue;

    // A window that is already open counts down to when it closes; one that hasn't opened counts down to when it opens.
    const daysAway = start <= now ? end - now : start - now;
    const when = exact
      ? itemWhen(item)
      : ongoing
        ? start <= now ? `ongoing until ${shortDate(end)}` : `starts ${shortDate(start)}`
        : start <= now ? `sometime by ${shortDate(end)}` : `sometime in ${itemWhen(item)}`;
    const entry: ReminderEntry = { item, daysAway, when, fuzzy: !exact };

    if (daysAway <= settings.short) out.short.push(entry);
    else if (daysAway <= settings.medium) out.medium.push(entry);
    else if (daysAway <= settings.long) out.long.push(entry);
  }

  const byUrgency = (a: ReminderEntry, b: ReminderEntry) =>
    a.daysAway - b.daysAway || Number(a.fuzzy) - Number(b.fuzzy) || a.item.priority - b.item.priority;
  out.overdue.sort((a, b) => b.daysAway - a.daysAway);
  for (const tier of ['short', 'medium', 'long'] as const) out[tier].sort(byUrgency);
  return out;
}
