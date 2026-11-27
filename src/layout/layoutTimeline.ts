import { dayNumber, daysInMonth, fromYmd, monthIndex, monthIndexParts, MONTH_NAMES, type ISODate } from '../../shared/dates.ts';
import { anchorDay, windowOf } from '../../shared/timing.ts';
import type { Item, Side } from '../../shared/types.ts';

/**
 * Turns items into a grid the view can paint without thinking:
 *
 *   rows     = "segments": one per month, with runs of empty months collapsed
 *   left     = deadlines, stacked in the row of the month they fall in
 *   chips    = vague plans that fit inside one row, stacked beside the spine
 *   bands    = plans spanning several rows (a season, a year), packed into lanes
 *
 * With `includePast`, the timeline is rebuilt from the earliest dated item instead of from today:
 * nothing is "overdue" any more, everything sits in its own month, and `todayIndex` says which
 * row holds today.
 *
 * Row height is left to CSS (a busy month simply grows), which is how the
 * timeline stays readable with lots of items and short with few.
 */

export interface Segment {
  index: number; // 0-based; grid row is index + 1
  kind: 'month' | 'gap';
  firstMonth: number; // month index (year*12 + month-1)
  lastMonth: number;
  label: string;
  /** Year heading to show above this segment, when it is the first in its year. */
  yearLabel: number | null;
  left: Item[];
  chips: Item[];
}

export interface Band {
  item: Item;
  rowStart: number; // 1-based grid row
  rowEnd: number; // exclusive
  lane: number; // 0-based
}

export interface TimelineLayout {
  overdue: Item[];
  /** Index of the segment that holds today (0 unless the past is shown). */
  todayIndex: number;
  segments: Segment[];
  bands: Band[];
  laneCount: number;
  someday: Item[];
}

const GAP_RUN = 3;
const MAX_MONTHS = 12 * 40;

const byDateThenPriority = (side: Side) => (a: Item, b: Item) =>
  (anchorDay(side, a.timing) ?? 0) - (anchorDay(side, b.timing) ?? 0) || a.priority - b.priority || a.title.localeCompare(b.title);

export function layoutTimeline(items: Item[], today: ISODate, options: { includePast?: boolean } = {}): TimelineLayout {
  const now = dayNumber(today);
  const currentMonth = monthIndex(now);

  const overdue: Item[] = [];
  const someday: Item[] = [];
  const active: Array<{ item: Item; start: number; end: number }> = [];

  for (const item of items) {
    const w = windowOf(item.timing);
    if (!w) someday.push(item);
    else if (w[1] < now && !options.includePast) overdue.push(item);
    else active.push({ item, start: w[0], end: w[1] });
  }
  overdue.sort((a, b) => (windowOf(a.timing)![1]) - (windowOf(b.timing)![1]));
  someday.sort((a, b) => a.priority - b.priority || a.title.localeCompare(b.title));

  const firstMonth = options.includePast
    ? Math.max(Math.min(currentMonth, ...active.map((a) => monthIndex(a.start))), currentMonth - MAX_MONTHS)
    : currentMonth;

  // Which month does each item hang in, and how far does it reach?
  const clampMonth = (mi: number) => Math.min(Math.max(mi, firstMonth), currentMonth + MAX_MONTHS);
  const placed = active.map(({ item, start, end }) => ({
    item,
    startDay: start,
    endDay: end,
    startMonth: clampMonth(monthIndex(start)),
    endMonth: clampMonth(monthIndex(end)),
    anchorMonth: clampMonth(monthIndex(anchorDay(item.side, item.timing)!)),
  }));

  const lastMonth = Math.min(
    Math.max(currentMonth + 2, ...placed.map((p) => p.endMonth)),
    currentMonth + MAX_MONTHS,
  );

  // A month keeps its own row if anything is attached to it or a band starts/ends there.
  const hasContent = new Set<number>([firstMonth, currentMonth]);
  for (const p of placed) {
    if (p.item.side === 'deadline') hasContent.add(p.anchorMonth);
    else {
      hasContent.add(p.startMonth);
      hasContent.add(p.endMonth);
    }
  }

  const segments: Segment[] = [];
  const monthToSegment = new Map<number, number>();
  for (let mi = firstMonth; mi <= lastMonth; ) {
    if (hasContent.has(mi)) {
      monthToSegment.set(mi, segments.length);
      segments.push(makeSegment(segments.length, 'month', mi, mi));
      mi += 1;
      continue;
    }
    let run = mi;
    while (run <= lastMonth && !hasContent.has(run)) run += 1;
    const length = run - mi;
    if (length >= GAP_RUN) {
      for (let k = mi; k < run; k++) monthToSegment.set(k, segments.length);
      segments.push(makeSegment(segments.length, 'gap', mi, run - 1));
    } else {
      for (let k = mi; k < run; k++) {
        monthToSegment.set(k, segments.length);
        segments.push(makeSegment(segments.length, 'month', k, k));
      }
    }
    mi = run;
  }

  // Year headings: the first segment, and any segment that begins a new year.
  let lastYear: number | null = null;
  for (const seg of segments) {
    const year = monthIndexParts(seg.firstMonth).y;
    if (year !== lastYear) seg.yearLabel = year;
    lastYear = year;
  }

  const bandCandidates: Array<{ item: Item; rowStart: number; rowEnd: number; startDay: number; endDay: number }> = [];
  for (const p of placed) {
    if (p.item.side === 'deadline') {
      segments[monthToSegment.get(p.anchorMonth)!].left.push(p.item);
      continue;
    }
    const rowStart = monthToSegment.get(p.startMonth)! + 1;
    const rowEnd = monthToSegment.get(p.endMonth)! + 2;
    // A duration is always a bar, even inside one month; a vague plan that fits one row is just a chip.
    if (rowEnd - rowStart <= 1 && p.item.side !== 'duration') segments[rowStart - 1].chips.push(p.item);
    else bandCandidates.push({ item: p.item, rowStart, rowEnd, startDay: p.startDay, endDay: p.endDay });
  }

  for (const seg of segments) {
    seg.left.sort(byDateThenPriority('deadline'));
    seg.chips.sort(byDateThenPriority('plan'));
  }

  // Greedy interval packing: earliest-starting band takes the first free lane; on a tie durations sit
  // nearest the spine, then the earliest starting, then the longest, then the most important. A lane is
  // free for a candidate when its real start/end days (not the month-rounded row) don't overlap the
  // lane's last item — two bands that are merely adjacent (one ends the day before the next begins) can
  // share a lane even though rounding to whole months makes their rows touch in the shared boundary
  // month. Among the lanes that are free, one already carrying the same category is preferred, so a
  // series (a thesis chapter's writing-then-revisions, a recurring term) stays on its own track instead
  // of trading places with an unrelated item that merely happens to start a day closer. An item with an
  // explicit `column` skips all of that and goes straight into that lane (1-based, so column 1 is lane 0) —
  // it's a direct, permanent pin rather than a guess.
  const isDuration = (i: Item) => Number(i.side !== 'duration');
  bandCandidates.sort((a, b) => a.rowStart - b.rowStart || isDuration(a.item) - isDuration(b.item) || a.startDay - b.startDay || (b.rowEnd - b.rowStart) - (a.rowEnd - a.rowStart) || a.item.priority - b.item.priority);
  const laneEndDays: number[] = [];
  const laneCategory: string[] = [];
  const laneBands: Band[][] = [];
  const ensureLane = (lane: number) => {
    while (laneEndDays.length <= lane) {
      laneEndDays.push(0);
      laneCategory.push('');
      laneBands.push([]);
    }
  };
  const bands: Band[] = bandCandidates.map((c) => {
    let lane: number;
    if (c.item.column != null) {
      lane = c.item.column - 1;
      ensureLane(lane);
    } else {
      lane = laneEndDays.findIndex((endDay, i) => endDay < c.startDay && laneCategory[i] === c.item.category);
      if (lane === -1) lane = laneEndDays.findIndex((endDay) => endDay < c.startDay);
      if (lane === -1) {
        lane = laneEndDays.length;
        ensureLane(lane);
      }
    }
    laneEndDays[lane] = c.endDay;
    laneCategory[lane] = c.item.category;
    const band: Band = { item: c.item, rowStart: c.rowStart, rowEnd: c.rowEnd, lane };
    laneBands[lane].push(band);
    return band;
  });

  // A lane's bands can still have rows that touch in a shared boundary month (rounding, not a real
  // overlap — already ruled out above by day). Give that month's row to whichever neighbour actually has
  // more of its real days in it, so a chain of tightly back-to-back bands — chapters of a thesis written
  // one after another, say — reads as one continuous track instead of spilling into extra lanes.
  const dayInfo = new Map(bandCandidates.map((c) => [c.item, { startDay: c.startDay, endDay: c.endDay }]));
  const daysInRow = (b: Band, row: number): number => {
    const { y, m } = monthIndexParts(segments[row - 1].firstMonth);
    const monthStart = fromYmd(y, m, 1);
    const monthEnd = fromYmd(y, m, daysInMonth(y, m));
    const info = dayInfo.get(b.item)!;
    return Math.max(0, Math.min(info.endDay, monthEnd) - Math.max(info.startDay, monthStart) + 1);
  };
  // Tries to make lane[idx] give up its current last row. If it only has that one row, it shifts one row
  // earlier instead of vanishing — recursively freeing that earlier row from its own predecessor first.
  const freeRow = (lane: Band[], idx: number, row: number): boolean => {
    const b = lane[idx];
    if (row - 1 >= b.rowStart) {
      b.rowEnd = row;
      return true;
    }
    if (idx === 0) return false;
    const wantRow = b.rowStart - 1;
    if (lane[idx - 1].rowEnd - 1 === wantRow && freeRow(lane, idx - 1, wantRow)) {
      b.rowStart = wantRow;
      b.rowEnd = row;
      return true;
    }
    return false;
  };
  for (const lane of laneBands) {
    for (let i = 1; i < lane.length; i++) {
      if (lane[i].rowStart >= lane[i - 1].rowEnd) continue;
      const row = lane[i - 1].rowEnd - 1;
      const curWins = daysInRow(lane[i], row) > daysInRow(lane[i - 1], row);
      if (curWins && freeRow(lane, i - 1, row)) continue;
      // Fall back to pushing the later band past the row (never below one row of its own).
      lane[i].rowStart = Math.min(row + 1, lane[i].rowEnd - 1);
    }
  }

  return { overdue, todayIndex: monthToSegment.get(currentMonth) ?? 0, segments, bands, laneCount: laneEndDays.length, someday };
}

function makeSegment(index: number, kind: Segment['kind'], first: number, last: number): Segment {
  const a = monthIndexParts(first);
  const b = monthIndexParts(last);
  const label = kind === 'month'
    ? MONTH_NAMES[a.m - 1].slice(0, 3)
    : a.y === b.y
      ? `${MONTH_NAMES[a.m - 1].slice(0, 3)}–${MONTH_NAMES[b.m - 1].slice(0, 3)}`
      : `${MONTH_NAMES[a.m - 1].slice(0, 3)} ${a.y}–${MONTH_NAMES[b.m - 1].slice(0, 3)} ${b.y}`;
  return { index, kind, firstMonth: first, lastMonth: last, label, yearLabel: null, left: [], chips: [] };
}

/** Which segment holds a given date — used to scroll to an item. */
export function segmentIndexForDay(layout: TimelineLayout, day: number): number {
  const mi = monthIndex(day);
  const found = layout.segments.findIndex((s) => mi >= s.firstMonth && mi <= s.lastMonth);
  return found === -1 ? 0 : found;
}
