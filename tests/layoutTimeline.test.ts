import { describe, expect, it } from 'vitest';
import { layoutTimeline } from '../src/layout/layoutTimeline.ts';
import { dayTiming, monthTiming, rangeTiming, seasonTiming, somedayTiming, yearTiming } from '../shared/timing.ts';
import { dayNumber } from '../shared/dates.ts';
import type { Item, Side, Timing } from '../shared/types.ts';

const TODAY = '2026-09-20';

let n = 0;
const item = (title: string, timing: Timing, side: Side): Item => ({
  id: String(++n), title, notes: '', url: '', category: '', priority: 2, status: 'open',
  side, timing, sourceId: null, span: '', linkedTo: null, createdAt: '', updatedAt: '',
});
const day = (iso: string) => dayTiming(dayNumber(iso), iso);
const seg = (l: ReturnType<typeof layoutTimeline>, label: string) => l.segments.find((s) => s.label === label);

describe('layoutTimeline', () => {
  it('starts at today and pins overdue items above the spine', () => {
    const l = layoutTimeline([item('late', day('2026-09-01'), 'deadline'), item('soon', day('2026-09-25'), 'deadline')], TODAY);
    expect(l.overdue.map((i) => i.title)).toEqual(['late']);
    expect(l.segments[0].label).toBe('Sep');
    expect(l.segments[0].left.map((i) => i.title)).toEqual(['soon']);
    expect(l.segments[0].yearLabel).toBe(2026);
  });

  it('puts deadlines in their month, sorted by date', () => {
    const l = layoutTimeline([
      item('b', day('2026-11-20'), 'deadline'),
      item('a', day('2026-11-02'), 'deadline'),
    ], TODAY);
    expect(seg(l, 'Nov')!.left.map((i) => i.title)).toEqual(['a', 'b']);
  });

  it('collapses runs of empty months but keeps short gaps', () => {
    const l = layoutTimeline([item('far', day('2027-06-10'), 'deadline'), item('near', day('2026-11-10'), 'deadline')], TODAY);
    const labels = l.segments.map((s) => s.label);
    expect(labels).toContain('Dec 2026–May 2027'); // six empty months in a row → one gap row
    expect(labels.filter((x) => x === 'Sep' || x === 'Oct' || x === 'Nov')).toHaveLength(3);
    expect(l.segments.find((s) => s.kind === 'gap')!.left).toHaveLength(0);
  });

  it('puts a single-month plan beside the spine as a chip', () => {
    const l = layoutTimeline([item('chip', monthTiming(2026, 11, 'November 2026'), 'plan')], TODAY);
    expect(seg(l, 'Nov')!.chips.map((i) => i.title)).toEqual(['chip']);
    expect(l.bands).toHaveLength(0);
  });

  it('makes a season a band spanning its rows, and packs overlaps into separate lanes', () => {
    const l = layoutTimeline([
      item('spring', seasonTiming('spring', 2027, 'spring 2027'), 'plan'),
      item('year', yearTiming(2027, '2027'), 'plan'),
      item('spring2', seasonTiming('spring', 2027, 'spring 2027'), 'plan'),
      item('summer', seasonTiming('summer', 2027, 'summer 2027'), 'plan'),
    ], TODAY);
    const byTitle = Object.fromEntries(l.bands.map((b) => [b.item.title, b]));
    const marRow = l.segments.findIndex((s) => s.label === 'Mar') + 1;
    const mayRow = l.segments.findIndex((s) => s.label === 'May') + 1;
    expect(byTitle.spring.rowStart).toBe(marRow);
    expect(byTitle.spring.rowEnd).toBe(mayRow + 1);
    // Three bands overlap in spring, so they must occupy three different lanes.
    expect(new Set([byTitle.year.lane, byTitle.spring.lane, byTitle.spring2.lane]).size).toBe(3);
    // Summer starts after spring ends, so it can reuse a lane.
    expect(l.laneCount).toBeLessThan(l.bands.length);
  });

  it('clamps a band that started in the past to the first row', () => {
    const l = layoutTimeline([item('this year', yearTiming(2026, '2026'), 'plan')], TODAY);
    expect(l.bands[0].rowStart).toBe(1);
  });

  it('places a deadline with a vague window at the month the window closes', () => {
    const l = layoutTimeline([item('by spring end', seasonTiming('spring', 2027, 'spring 2027'), 'deadline')], TODAY);
    expect(seg(l, 'May')!.left.map((i) => i.title)).toEqual(['by spring end']);
  });

  it('sets undated items aside as someday', () => {
    const l = layoutTimeline([item('maybe', somedayTiming(), 'plan')], TODAY);
    expect(l.someday.map((i) => i.title)).toEqual(['maybe']);
    expect(l.segments.length).toBeGreaterThan(0);
  });

  it('copes with no items', () => {
    const l = layoutTimeline([], TODAY);
    expect(l.segments.length).toBe(3);
    expect(l.bands).toEqual([]);
  });
});

describe('layoutTimeline: showing the past', () => {
  const past = [item('old', day('2026-05-10'), 'deadline'), item('soon', day('2026-09-25'), 'deadline')];

  it('starts at the earliest item, puts old items in their month and has nothing overdue', () => {
    const l = layoutTimeline(past, TODAY, { includePast: true });
    expect(l.overdue).toHaveLength(0);
    expect(l.segments[0].label).toBe('May');
    expect(l.segments[0].left.map((i) => i.title)).toEqual(['old']);
    expect(l.segments[0].yearLabel).toBe(2026);
  });

  it('says which row holds today', () => {
    const l = layoutTimeline(past, TODAY, { includePast: true });
    expect(l.segments[l.todayIndex].label).toBe('Sep');
    expect(layoutTimeline(past, TODAY).todayIndex).toBe(0);
  });

  it('is the same as the normal layout when nothing is in the past', () => {
    const future = [item('soon', day('2026-09-25'), 'deadline')];
    expect(layoutTimeline(future, TODAY, { includePast: true }).segments.map((s) => s.label))
      .toEqual(layoutTimeline(future, TODAY).segments.map((s) => s.label));
  });
});

describe('layoutTimeline: life events', () => {
  it('sits on the right as a chip in the month of its date, not on the deadline side', () => {
    const l = layoutTimeline([item('wedding', dayTiming(dayNumber('2026-11-14'), 'x'), 'life')], TODAY);
    expect(seg(l, 'Nov')!.chips.map((i) => i.title)).toEqual(['wedding']);
    expect(seg(l, 'Nov')!.left).toHaveLength(0);
    expect(l.bands).toHaveLength(0);
  });
});

describe('layoutTimeline: durations', () => {
  const span = (title: string, s: string, e: string) => item(title, rangeTiming(dayNumber(s), dayNumber(e), 'x'), 'duration');

  it('draws a bar from its start month to its end month', () => {
    const l = layoutTimeline([span('book', '2026-10-05', '2026-12-20')], TODAY);
    const rows = (label: string) => l.segments.findIndex((s) => s.label === label) + 1;
    expect(l.bands).toHaveLength(1);
    expect(l.bands[0]).toMatchObject({ rowStart: rows('Oct'), rowEnd: rows('Dec') + 1 });
  });

  it('is still a bar when it fits inside one month', () => {
    const l = layoutTimeline([span('sprint', '2026-11-03', '2026-11-20')], TODAY);
    expect(l.bands.map((b) => b.item.title)).toEqual(['sprint']);
    expect(seg(l, 'Nov')!.chips).toHaveLength(0);
  });

  it('starts at the top when already under way, and goes overdue once it has ended', () => {
    const under = layoutTimeline([span('now', '2026-08-01', '2026-11-30')], TODAY);
    expect(under.bands[0].rowStart).toBe(1);
    const over = layoutTimeline([span('done-ish', '2026-05-01', '2026-08-30')], TODAY);
    expect(over.overdue.map((i) => i.title)).toEqual(['done-ish']);
  });

  it('sits nearer the spine than a vague plan that starts in the same month', () => {
    const l = layoutTimeline([
      item('vague', seasonTiming('fall', 2026, 'fall 2026'), 'plan'),
      span('bar', '2026-09-25', '2026-11-25'),
    ], TODAY);
    const lane = Object.fromEntries(l.bands.map((b) => [b.item.title, b.lane]));
    expect(lane.bar).toBeLessThan(lane.vague);
  });
});
